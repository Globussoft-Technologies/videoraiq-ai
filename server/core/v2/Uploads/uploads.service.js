import path from "path";
import config from "config";
import { ZipArchive } from "archiver";
import { PassThrough } from "stream";
import Response from "../../../utils/response.js";
import logger from "../../../utils/logger.js";
import fs from 'fs';
import authorizedUsersModel from "../authorizedUsers/authorizedUsers.model.js";
import {
    putMediaV2,
    streamMediaV2,
    deleteMediaV2,
    mediaExistsV2,
} from "../adminStorage/mediaStorage.v2.js";
import { parseV2StoragePath } from "../adminStorage/adminStorage.resolver.js";

const cacheDir = path.join('/tmp', 'media-cache'); // You can change this to './cache' or any path
export const MAX_FILE_UPLOAD_BYTES = 25 * 1024 * 1024;
if (!fs.existsSync(cacheDir)) {
    fs.mkdirSync(cacheDir, {
        recursive: true
    });
}

export function publicMediaPath(mediaPath) {
    const basePath = String(config.get("SFTP.Path") || "").replace(/\/+$/, "");
    return basePath && mediaPath.startsWith(`${basePath}/`)
        ? mediaPath.slice(basePath.length)
        : mediaPath;
}

class UploadService {
    async downloadZip(req, res) {
        try {
            const files = Array.isArray(req.body?.files) ? req.body.files : [];
            if (!files.length || files.length > 100) {
                return res.status(400).json({ status: 'failed', message: 'Provide between 1 and 100 media files.' });
            }

            const archive = new ZipArchive({ zlib: { level: 0 } });
            archive.on('error', (error) => {
                logger.error('Error streaming media ZIP:', error);
                if (!res.headersSent) res.status(500).json({ status: 'failed', message: `Failed to create ZIP: ${error.message}` });
                else res.destroy(error);
            });
            res.status(200);
            res.setHeader('Content-Type', 'application/zip');
            res.setHeader('Content-Disposition', 'attachment; filename="box-packing-snapshots.zip"');
            res.setHeader('Access-Control-Allow-Origin', '*');
            archive.pipe(res);

            for (const file of files) {
                const mediaPath = String(file?.path || '').trim();
                if (!mediaPath || mediaPath.includes('..')) continue;
                const buffer = await this.readMediaBuffer(mediaPath);
                const name = String(file?.name || path.basename(mediaPath)).replace(/[^a-z0-9._-]+/gi, '-').slice(0, 100) || 'snapshot.jpg';
                archive.append(buffer, { name });
            }
            await archive.finalize();
        } catch (error) {
            console.error('Error creating media ZIP:', error);
            if (!res.headersSent) res.status(error.statusCode || 500).json({ status: 'failed', message: `Failed to create ZIP: ${error.message}` });
            else res.destroy(error);
        }
    }

    async readMediaBuffer(mediaPath) {
        const output = new PassThrough();
        output.setHeader = () => {};
        output.headersSent = false;
        const chunks = [];
        output.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        const finished = new Promise((resolve, reject) => {
            output.once('end', resolve);
            output.once('error', reject);
        });
        await streamMediaV2(mediaPath, output);
        await finished;
        return Buffer.concat(chunks);
    }

    async uploadMedia(req, res, next) {
        try {
            const { mediaType, folderName } = req.query;
            const file = req.file;

            if (!['image', 'video', 'file'].includes(mediaType)) {
                return res.status(400).json(
                    Response.errorResp('Validation Failed!', 'Invalid or missing mediaType (must be "image", "video" or "file")')
                );
            }
            if (typeof folderName !== 'string' || !folderName.trim()) {
                return res.status(400).json(
                    Response.errorResp('Validation Failed!', 'Missing folderName in query.')
                );
            }
            if (!file) {
                return res.status(400).json(
                    Response.errorResp('Validation Failed!', 'No file uploaded.')
                );
            }
            if (mediaType === 'file') {
                if (!req?.verified?.userData?.adminId) {
                    return res.status(403).json(Response.accessDeniedResp('An organisation account is required to upload files.'));
                }
                if (file.buffer.length > MAX_FILE_UPLOAD_BYTES) {
                    return res.status(413).json(Response.errorResp('Validation Failed!', 'Files must not exceed 25 MB.'));
                }
            }

            const extension = path.extname(file.originalname).toLowerCase();
            const allowedImageTypes = [
                '.jpg', '.jpeg', '.jpe', '.jfif', '.png', '.gif', '.webp',
                '.bmp', '.dib', '.tiff', '.tif', '.svg', '.svgz', '.ico',
                '.avif', '.heic', '.heif', '.apng', '.pjpeg', '.pjp', '.raw',
                '.cr2', '.nef', '.arw', '.dng', '.orf', '.rw2', '.psd', '.ai', '.eps'
            ];
            const allowedVideoTypes = ['.mp4', '.mov', '.avi', '.mkv'];

            const isValid =
                mediaType === 'file' ||
                (mediaType === 'image' && allowedImageTypes.includes(extension)) ||
                (mediaType === 'video' && allowedVideoTypes.includes(extension));

            if (!isValid) {
                return res.status(400).json(
                    Response.errorResp('Validation Failed!', `Invalid file format for mediaType "${mediaType}".`)
                );
            }

            const result = await putMediaV2({
                adminId: req?.verified?.userData?.adminId,
                buffer: file.buffer,
                mediaType,
                folderName,
                originalName: file.originalname,
            });

            return res.status(200).json({
                status: 'success',
                message: `${mediaType} uploaded successfully.`,
                data: {
                    originalName: file.originalname,
                    remotePath: publicMediaPath(result),
                },
            });

        } catch (error) {
            logger.error('Error uploading media:', error);
            return res.status(500).json(
                Response.errorResp(`Failed to upload media: ${error.message}`, error.message)
            );
        }
    }



    async fetchMedia(req, res) {
        const cancellation = new AbortController();
        const deadline = setTimeout(() => cancellation.abort(), 20_000);
        const onDisconnect = () => {
            if (!res.writableEnded) cancellation.abort();
        };
        req.once?.("aborted", onDisconnect);
        res.once?.("close", onDisconnect);
        try {
            const mediaPath = req.params.mediaPath;

            if (!mediaPath || !mediaPath.trim()) {
                return res.status(400).json({ status: "failed", message: "mediaPath parameter is required." });
            }
            if (mediaPath.includes("..")) {
                return res.status(400).json({ status: "failed", message: "Invalid media path." });
            }

            const fileName = path.basename(mediaPath);
            const contentType = getManualMimeType(fileName);

            res.setHeader("Content-Type", contentType);
            const reportMatch = /\/reports\/.*\.(pdf|csv)$/i.exec(mediaPath);
            const requestedName = String(req.query?.download || "");
            const namedIncidentReport = reportMatch
                && /\/reports\/[^/]+\/[^/]+$/i.test(mediaPath)
                && /(?:^|-)report\.(pdf|csv)$/i.test(requestedName)
                && !/^attendance-report\.(pdf|csv)$/i.test(requestedName)
                && fileName.toLowerCase().endsWith(`-${requestedName.toLowerCase()}`);
            const namedDepartmentReport = reportMatch
                && req.query?.reportName === "department"
                && fileName.toLowerCase().endsWith(`-${requestedName.toLowerCase()}`);
            if (namedIncidentReport || namedDepartmentReport) {
                res.setHeader("Content-Disposition", contentDispositionFor(requestedName, fileName));
            } else if (reportMatch) {
                res.setHeader("Content-Disposition", `attachment; filename="AttendanceReport.${reportMatch[1].toLowerCase()}"`);
            } else {
                res.setHeader("Content-Disposition", contentDispositionFor(req.query?.download, fileName));
            }
            res.setHeader("Accept-Ranges", "bytes");
            res.setHeader("Access-Control-Allow-Origin", "*");
            res.setHeader("Cross-Origin-Opener-Policy", "*");
            res.setHeader("Cross-Origin-Resource-Policy", "*");

            await streamMediaV2(mediaPath, res, { signal: cancellation.signal });

        } catch (error) {
            if (cancellation.signal.aborted && (res.destroyed || req.aborted)) return;
            console.error("Error fetching media:", error);
            if (!res.headersSent) {
                res.status(cancellation.signal.aborted ? 504 : error.statusCode || 500).json({ status: "failed", message: cancellation.signal.aborted ? 'Media storage timed out.' : `Failed to fetch media: ${error.message}` });
            } else if (!res.writableEnded) {
                res.destroy(error);
            }
        } finally {
            clearTimeout(deadline);
            req.off?.("aborted", onDisconnect);
            res.off?.("close", onDisconnect);
        }
    }

    async deleteMedia(req, res, next) {
        try {
            const { mediaPath } = req.query;

            if (!mediaPath || !mediaPath.trim()) {
                return res.status(400).json({ status: 'failed', message: 'mediaPath query parameter is required.' });
            }
            if (mediaPath.includes('..')) {
                return res.status(400).json({ status: 'failed', message: 'Invalid media path.' });
            }
            const encodedOwner = parseV2StoragePath(mediaPath)?.adminId;
            const requestOwner = String(req?.verified?.userData?.adminId || '');
            if (encodedOwner && encodedOwner !== requestOwner) {
                return res.status(403).json({ status: 'failed', message: 'Media belongs to another organisation.' });
            }

            const cachedFilePath = path.join(cacheDir, path.basename(mediaPath));
            if (fs.existsSync(cachedFilePath)) {
                fs.unlinkSync(cachedFilePath);
            }

            const exists = await mediaExistsV2(mediaPath);
            if (!exists) {
                return res.status(404).json({ status: 'failed', message: 'File not found in storage.' });
            }

            await deleteMediaV2(mediaPath);

            return res.status(200).json({ status: 'success', message: 'Media deleted successfully.' });

        } catch (error) {
            logger.error('Error delete media:', error);
            return res.status(500).json({ status: 'failed', message: `Failed to delete media: ${error.message}` });
        }
    }

    async deleteUserMedia(req, res, next) {
        try {
            const { mediaPath, userId } = req.query;

            if (!mediaPath || !mediaPath.trim()) {
                return res.status(400).json({ status: 'failed', message: 'mediaPath query parameter is required.' });
            }
            if (mediaPath.includes('..')) {
                return res.status(400).json({ status: 'failed', message: 'Invalid media path.' });
            }
            const encodedOwner = parseV2StoragePath(mediaPath)?.adminId;
            const requestOwner = String(req?.verified?.userData?.adminId || '');
            if (encodedOwner && encodedOwner !== requestOwner) {
                return res.status(403).json({ status: 'failed', message: 'Media belongs to another organisation.' });
            }

            const adminId = req?.verified?.userData?.adminId;
            const userDetails = await authorizedUsersModel.findOne({ _id: userId, adminId });
            if (!userDetails) {
                return res.status(404).json({ status: 'failed', message: 'User not found.' });
            }

            userDetails.profilePics = userDetails.profilePics.filter(pic => pic !== mediaPath);
            await userDetails.save();

            const cachedFilePath = path.join(cacheDir, path.basename(mediaPath));
            if (fs.existsSync(cachedFilePath)) {
                fs.unlinkSync(cachedFilePath);
            }

            const exists = await mediaExistsV2(mediaPath);
            if (!exists) {
                return res.status(404).json({ status: 'failed', message: 'File not found in storage.' });
            }

            await deleteMediaV2(mediaPath);

            return res.status(200).json({ status: 'success', message: 'Media deleted successfully.' });

        } catch (error) {
            logger.error('Error delete media:', error);
            return res.status(500).json({
                status: 'failed',
                message: `Failed to delete media: ${error.message}`,
            });
        }
    }


}

export function getManualMimeType(fileName) {
    const ext = path.extname(fileName).toLowerCase();

    switch (ext) {
        case '.mp4':
            return 'video/mp4';
        case '.webm':
            return 'video/webm';
        case '.ogg':
            return 'video/ogg';
        case '.mp3':
            return 'audio/mpeg';
        case '.wav':
            return 'audio/wav';
        case '.mov':
            return 'video/quicktime';
        case '.jpg':
            return 'image/jpg';
        case '.jpeg':
            return 'image/jpeg';
        case '.png':
            return 'image/png';
        case '.gif':
            return 'image/gif';
        case '.pdf':
            return 'application/pdf';
        case '.csv':
            return 'text/csv';
        case '.xlsx':
            return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        default:
            return 'application/octet-stream';
    }
};

/**
 * Stored object keys are "<epoch>-<uuid>-<originalName>" (see putMedia), so a
 * browser saving a linked file names it after that key. Passing ?download=<name>
 * on the fetch URL names the saved file instead — used by the attendance
 * auto-email report links, which want attendancereport_<timestamp>.<ext>.
 * Without the param, media keeps rendering inline exactly as before.
 */
export function contentDispositionFor(requested, fallbackName) {
    if (requested === undefined) return 'inline';
    const name = safeDownloadName(requested) || safeDownloadName(fallbackName) || 'download';
    // filename* (RFC 5987) carries any non-ASCII characters; the plain
    // filename= stays for clients that ignore the extended form.
    return `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

// The name is caller-supplied, so strip anything that could break out of the
// header (quotes, CR/LF) or address a different path (separators, leading dots).
function safeDownloadName(value) {
    return String(value ?? '')
        .replace(/[/\\]/g, '_')
        .replace(/[\r\n";]/g, '')
        .replace(/^\.+/, '')
        .trim()
        .slice(0, 200);
}


export default new UploadService();
