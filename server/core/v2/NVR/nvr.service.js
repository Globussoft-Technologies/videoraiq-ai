import DigestFetch from "digest-fetch";
import axios from "axios";
import NVR from "./nvr.model.js";
import Camera from "../channels/channels.model.js";
import logger from "../../../utils/logger.js";
import NVRValidation from "./nvr.validate.js";
import { decrypt, encrypt } from "../../../utils/cryptoUtils.js";
import Response from "../../../utils/response.js";
import brandHandlers, { updateHandlers } from "./nvr.brands.js";
import DeleteService from "../../../services/delete.service.js";
import { logDeviceDeletion, resolveDeletionAccount } from "../../../services/deviceDeletionLog.service.js";
import Channel from "../channels/channels.model.js";
import adminModel from "../admin/admin.model.js";
import authorizedChannelsModel from "../cameraRestrictions/authorizedChannels.model.js";
import net from "net";
import config from "config";
import { autoSyncLocations } from "../../../utils/helperFunctions.js";
import { isInstallerManaged, buildRTSPUrl, updateCameraStream, registerCameraStream, buildStreamingUrl } from "../../../utils/rtspStream.js";
import { parseXml } from "../../../utils/xmlParse.js";
import mongoose from "mongoose";
import { emitCameraLimit } from "../../../socket.js";
import { isLicensingEnforced } from "../clientConfig/detectionLicense.service.js";
import { fetchHoneywellTvtCameras } from "./honeywellTvt.js";
import { fetchUniviewCameras } from "./uniview.js";
import { isapiPrefix } from "./isapiPrefix.js";

/**
 * A channel's identifier, whichever field this deployment stores it in.
 *
 * cloudSchema has `channelId`; localSchema has `localChannelId` and NO
 * channelId at all, so mongoose silently drops it on write. The NVR device,
 * meanwhile, always reports `channelId`. Keying on `cam.channelId` alone
 * therefore matched nothing on-prem: camera selection saved as "no changes
 * made", the Manage Cameras modal showed every box unchecked, and any count
 * built from that comparison came out as zero.
 */
const channelKey = (cam) => String(cam?.channelId ?? cam?.localChannelId ?? "");
const APP_ENV = config.get("APP_ENV");
const isLocalAppEnv = (appEnv) => appEnv === "local" || appEnv === "onprem";
const resolveAppEnv = (admin) => admin?.appEnv || APP_ENV;

const directCameraView = (camera) => ({
  channelId: camera.channelId,
  name: camera.name,
  isAdded: camera.isAdded,
  dbId: camera._id,
  hasRtspUrl: Boolean(camera.manualRtspUrl),
});

const rejectDirectCameraLimit = (res, requested, { limit, inUse, remaining }) => {
  const excess = requested - remaining;
  const message = limit <= 0
    ? "You do not have any camera license. Please contact support to enable cameras."
    : `Your licence covers ${limit} camera${limit === 1 ? "" : "s"}, and ` +
      `${inUse} ${inUse === 1 ? "is" : "are"} already added. You can add ` +
      `${remaining} more. Remove ${excess} RTSP URL${excess === 1 ? "" : "s"} to continue.`;

  return res.status(403).json(
    Response.accessDeniedResp(message, {
      code: "CAMERA_LICENSE_EXCEEDED",
      limit,
      inUse,
      requested,
      remaining,
    }),
  );
};

class NVRService {
  // old
  async registerNvr(req, res, _next) {
    try {
      const { error, value } = NVRValidation.registerNVR(req.body);
      if (error) {
        return res
          .status(400)
          .json(Response.userFailResp("Validation Failed", error.message));
      }

      const { brand } = value;
      const handler = brandHandlers[brand?.toLowerCase()];
      if (!handler) {
        return res
          .status(400)
          .json(
            Response.userFailResp(
              "Unsupported brand",
              "NVR brand not supported",
            ),
          );
      }

      return await handler(req, res); // Call brand-specific handler
    } catch (error) {
      logger.error("Register NVR Error:", error);
      return res
        .status(500)
        .json(Response.errorResp("NVR registration failed", error.message));
    }
  }
  // new
  /**
   * How many more cameras this user may mark isAdded, given the superadmin's
   * purchasedCameras licence. Never negative.
   *
   * Unlike v1's copy, zero purchased means zero remaining rather than
   * "uncapped". A client on zero cameras is now frozen out of the app entirely
   * (see socket.js `licensed`), so treating 0 as unlimited here would let them
   * quietly add cameras they have no licence for.
   */
  async getRemainingCameraLimit(userId) {
    return (await this.getCameraCapacity(userId)).remaining;
  }

  async getCameraCapacity(userId) {
    // On-prem there is no licence to spend against — the customer owns the box.
    if (!isLicensingEnforced()) {
      return { limit: Infinity, inUse: 0, remaining: Infinity };
    }

    const admin = await adminModel
      .findOne({ user_id: userId })
      .select("purchasedCameras")
      .lean();
    const limit = Number(admin?.purchasedCameras) || 0;
    const inUse = await Channel.countDocuments({ userId, isAdded: true });
    return { limit, inUse, remaining: Math.max(limit - inUse, 0) };
  }

  async getEffectiveAppEnv(req, admin = null) {
    if (admin) return resolveAppEnv(admin);

    const adminId = req?.verified?.userData?.adminId;
    const userId = req?.verified?.userData?.user_id;
    const adminDoc = adminId
      ? await adminModel.findById(adminId).select("appEnv").lean()
      : await adminModel.findOne({ user_id: userId }).select("appEnv").lean();

    return resolveAppEnv(adminDoc);
  }

  async addNvr(req, res, _next) {
    try {
      const userId = req?.verified?.userData?.user_id;
      const adminId = req?.verified?.userData?.adminId;

      const isAdminExist = await adminModel.findOne({ user_id: userId });
      if (!isAdminExist) {
        return res
          .status(400)
          .json(Response.userFailResp("Please provide valid user_id"));
      }
      const { error, value } = NVRValidation.registerNvrMetadataSchema(
        req.body,
      );

      if (error) {
        const messages = error.details.map((d) => d.message);
        return res
          .status(400)
          .json(Response.userFailResp("Validation error", messages));
      }

      const existingNvr = await NVR.findOne({
        userId,
        domain: value.nvr.domain,
        localNvrId: value.nvr.localNvrId,
      });

      if (existingNvr) {
        // Installer retries sync the same recorder rather than duplicating it.
        req.params = { ...req.params, id: String(existingNvr._id) };
        const { localNvrId, ...metadata } = value.nvr;
        req.body = { ...metadata, cameras: value.cameras };
        return this.updateNvr(req, res, _next);
      }

      const { nvr, cameras } = value;

      // ponytail: hard cap of 2 channels, only for user_id "46"; generalize to a plan/config field when tiers exist
      const MAX_CHANNELS_PER_USER = 2;
      if (String(userId) === "46") {
        const existingChannelCount = await Channel.countDocuments({
          userId,
          isAdded: true,
        });
        if (existingChannelCount + cameras.length > MAX_CHANNELS_PER_USER) {
          return res
            .status(400)
            .json(
              Response.userFailResp(
                `Channel limit reached. A maximum of ${MAX_CHANNELS_PER_USER} channels are allowed for this user (${existingChannelCount} already added).`,
              ),
            );
        }
      }

      // Allot cameras only up to the admin's remaining purchased-camera limit;
      // the rest are stored as isAdded:false — discovered and available, but not
      // counted against the licence. Registering a 32-channel NVR on a
      // 1-camera licence previously added all 32.
      const remaining = await this.getRemainingCameraLimit(userId);
      let addedSoFar = 0;

      // Save NVR metadata
      const savedNvr = await NVR.create({
        userId,
        ...nvr,
        managementSource: "installer",
        // remaining is Infinity on-prem, so Math.min keeps the real count.
        cameraCount: Math.min(cameras.length, remaining),
      });

      const cameraDocs = cameras.map((cam) => {
        const isAdded = addedSoFar < remaining;
        if (isAdded) addedSoFar++;
        return {
          userId,
          nvrId: savedNvr._id,
          isAdded,
          ...cam,
        };
      });

      const savedCameras = await Camera.insertMany(cameraDocs);

      // Cameras were just allotted — push the new limit snapshot.
      emitCameraLimit({ userId, adminId: adminId || isAdminExist._id });

      // Trigger location auto-sync in background
      autoSyncLocations(
        { _id: adminId || isAdminExist._id },
        { user_id: userId },
      ).catch((err) => {
        logger.error("Failed to auto-sync locations after NVR addition", err);
      });

      return res.status(201).json(
        Response.userSuccessResp("NVR metadata registered successfully", {
          nvr: savedNvr,
          cameras: savedCameras,
        }),
      );
    } catch (error) {
      logger.error("Add NVR Error:", error);
      return res
        .status(500)
        .json(Response.errorResp("NVR addition failed", error.message));
    }
  }
  // ! new
  // async updateNvr(req, res, _next) {
  //   try {
  //     const { id: nvrId } = req.params;

  //     if (!nvrId) {
  //       return res
  //         .status(400)
  //         .json(Response.userFailResp("NVR ID is required"));
  //     }
  //     const { error, value } = NVRValidation.nvrSchema().validate(req.body);

  //     if (error) {
  //       const messages = error.details.map((d) => d.message);
  //       return res
  //         .status(400)
  //         .json(Response.userFailResp("Validation error", messages));
  //     }

  //     // Check if NVR exists
  //     const existingNvr = await NVR.findOne({ localNvrId: nvrId });
  //     if (!existingNvr) {
  //       return res.status(404).json(Response.notFoundResp("NVR not found"));
  //     }

  //     // Update NVR details
  //     const updatedNvr = await NVR.findByIdAndUpdate(existingNvr?._id, value, {
  //       new: true,
  //       runValidators: true,
  //     });

  //     return res.status(200).json(
  //       Response.userSuccessResp("NVR updated successfully", {
  //         nvr: updatedNvr,
  //       })
  //     );
  //   } catch (error) {
  //     logger.error("Update NVR Error:", error);
  //     return res
  //       .status(500)
  //       .json(Response.errorResp("NVR update failed", error.message));
  //   }
  // }
  // ! old
  async updateNvr(req, res, _next) {
    try {
      const { id: nvrId } = req.params;

      // 1. Validate NVR ID
      if (!nvrId) {
        return res
          .status(400)
          .json(Response.userFailResp("NVR ID is required"));
      }

      // only for on premise
      const effectiveAppEnv = await this.getEffectiveAppEnv(req);
      const ownerId = req?.verified?.userData?.user_id;
      const targetNvr = await NVR.findOne({ userId: ownerId, $or: [
        ...(mongoose.Types.ObjectId.isValid(nvrId) ? [{ _id: nvrId }] : []),
        { localNvrId: nvrId },
      ] });
      if (!targetNvr) return res.status(404).json(Response.notFoundResp("NVR not found"));
      if (isInstallerManaged(targetNvr) || isLocalAppEnv(effectiveAppEnv)) {
        const userId = ownerId;
        const { error, value } = NVRValidation.updateNvrLocalSchema(req.body);

        if (error) {
          const messages = error.details.map((d) => d.message);
          return res
            .status(400)
            .json(Response.userFailResp("Validation error", messages));
        }

        // Check if NVR exists
        const existingNvr = targetNvr;
        if (!existingNvr) {
          return res.status(404).json(Response.notFoundResp("NVR not found"));
        }

        // Separate cameras from NVR metadata
        const { cameras, ...nvrFields } = value;

        // Update NVR metadata (only fields that were provided)
        const nvrUpdate = {};
        for (const [key, val] of Object.entries(nvrFields)) {
          if (val !== undefined) nvrUpdate[key] = val;
        }

        // Sync cameras if provided
        const syncResult = { created: [], updated: [], skipped: [], removed: [] };

        if (Array.isArray(cameras) && cameras.length > 0) {
          // Fetch existing channels for this NVR
          const existingChannels = await Camera.find({
            nvrId: existingNvr._id,
          }).setOptions({ includeInactive: true });
          const channelMap = new Map(
            existingChannels.map((ch) => [ch.localChannelId, ch]),
          );

          // ponytail: hard cap of 2 channels, only for user_id "46"; generalize to a plan/config field when tiers exist.
          // Only NEW channels count against the cap — editing existing ones is always allowed.
          const MAX_CHANNELS_PER_USER = 2;
          if (String(userId) === "46") {
            const newChannelCount = cameras.filter(
              (cam) => !channelMap.has(cam.localChannelId),
            ).length;
            if (newChannelCount > 0) {
              const existingChannelCount = await Channel.countDocuments({
                userId,
                isAdded: true,
              });
              if (existingChannelCount + newChannelCount > MAX_CHANNELS_PER_USER) {
                return res
                  .status(400)
                  .json(
                    Response.userFailResp(
                      `Channel limit reached. A maximum of ${MAX_CHANNELS_PER_USER} channels are allowed for this user (${existingChannelCount} already added).`,
                    ),
                  );
              }
            }
          }

          // Sync sends the full ticked set: a stored installer camera missing from
          // it was unticked. Hide it (isAdded:false) instead of deleting, so its
          // settings and history survive and ticking it again brings it back.
          // Runs before the limit read so the freed licences can be reused below.
          const ticked = new Set(cameras.map((cam) => cam.localChannelId));
          const unticked = existingChannels.filter(
            (ch) => ch.isAdded && ch.localChannelId && !ticked.has(ch.localChannelId),
          );
          if (unticked.length) {
            await Camera.updateMany(
              { _id: { $in: unticked.map((ch) => ch._id) } },
              { $set: { isAdded: false } },
            );
          }
          syncResult.removed = unticked.map((ch) => ({ localChannelId: ch.localChannelId }));

          let remaining = await this.getRemainingCameraLimit(userId);
          for (const cam of cameras) {
            const existing = channelMap.get(cam.localChannelId);

            if (existing) {
              // Update existing channel
              let changed = false;
              // Ticked again (or stored hidden while over the licence): re-activate
              // the same row if a licence is free.
              if (!existing.isAdded && remaining-- > 0) {
                existing.isAdded = true;
                changed = true;
              }
              if (cam.name && cam.name !== existing.name) {
                existing.name = cam.name;
                changed = true;
              }
              if (
                cam.streamingPath &&
                cam.streamingPath !== existing.streamingPath
              ) {
                existing.streamingPath = cam.streamingPath;
                changed = true;
              }
              if (changed) {
                await existing.save();
                syncResult.updated.push({
                  localChannelId: cam.localChannelId,
                  name: existing.name,
                });
              } else {
                syncResult.skipped.push({
                  localChannelId: cam.localChannelId,
                  reason: "No changes",
                });
              }
            } else {
              // Create new channel
              const newChannel = await Camera.create({
                userId,
                nvrId: existingNvr._id,
                name: cam.name,
                streamingPath: cam.streamingPath,
                localChannelId: cam.localChannelId,
                isAdded: remaining-- > 0,
              });
              syncResult.created.push({
                _id: newChannel._id,
                localChannelId: cam.localChannelId,
                name: cam.name,
              });
            }
          }

          // Update camera count
          const totalCameras = await Camera.countDocuments({
            nvrId: existingNvr._id,
            isAdded: true,
          })
          nvrUpdate.cameraCount = totalCameras;
        }

        const updatedNvr = Object.keys(nvrUpdate).length
          ? await NVR.findByIdAndUpdate(existingNvr._id, nvrUpdate, {
              new: true,
              runValidators: true,
            })
          : existingNvr;

        emitCameraLimit({ userId });
        return res.status(200).json(
          Response.userSuccessResp("NVR updated successfully", {
            nvr: updatedNvr,
            cameras: syncResult,
          })
        );
      }

      // 2. Validate input
      const { error, value } = NVRValidation.updateNVR(req.body);
      if (error) {
        return res
          .status(400)
          .json(Response.userFailResp("Validation Failed", error.message));
      }

      const {
        ip: encryptedIp, // frontend already encrypted the IP
        port,
        username,
        rtspPort,
        nvrName,
        oldPassword,
        newPassword,
        location,
      } = value;

      // Decrypt for comparisons and device auth; store encryptedIp directly
      const ip = decrypt(encryptedIp);

      // 3. Fetch existing NVR
      const existingNvr = await NVR.findById(nvrId);
      if (!existingNvr) {
        return res.status(404).json(Response.notFoundResp("NVR not found"));
      }

      const decryptedOldPassword = decrypt(existingNvr.password);

      // 4. Determine if any credentials changed
      // Compare against the decrypted stored IP so the check is meaningful
      const decryptedStoredIp = decrypt(existingNvr.ip);
      const credentialsChanged =
        ip !== decryptedStoredIp ||
        port !== existingNvr.port ||
        username !== existingNvr.username ||
        !!newPassword;

      const rtspChanged = rtspPort !== existingNvr.rtspPort;

      let passwordToUse = decryptedOldPassword;

      // 5. Handle password update
      if (newPassword || oldPassword) {
        if (!oldPassword) {
          return res
            .status(400)
            .json(Response.userFailResp("Old password is required"));
        }

        if (!newPassword) {
          return res
            .status(400)
            .json(Response.userFailResp("New password is required"));
        }

        if (oldPassword !== decryptedOldPassword) {
          return res
            .status(400)
            .json(Response.userFailResp("Old password is incorrect"));
        }

        passwordToUse = newPassword;
      }

      // 6. If credentials changed, validate with the NVR
      if (credentialsChanged) {
        if (existingNvr.brand === "hikvision" || existingNvr.brand === "prama") {
          const testClient = new DigestFetch(username, passwordToUse);
          const testRes = await testClient.fetch(
            `http://${ip}:${port}/${await isapiPrefix(testClient, `http://${ip}:${port}`, existingNvr.brand)}/System/deviceInfo`,
          );

          if (!testRes.ok) {
            return res
              .status(400)
              .json(
                Response.userFailResp(
                  "Hikvision NVR authentication failed with new credentials",
                ),
              );
          }
        } else if (existingNvr.brand === "cpplus") {
          const testClient = new DigestFetch(username, passwordToUse);
          const testRes = await testClient.fetch(
            `http://${ip}:${port}/cgi-bin/magicBox.cgi?action=getSystemInfo`,
          );
          if (!testRes.ok) {
            return res
              .status(400)
              .json(
                Response.userFailResp(
                  "CPPlus NVR authentication failed with new credentials",
                ),
              );
          }
        } else if (existingNvr.brand === "dahua") {
          // TODO: Add Dahua auth test logic
        } else if (existingNvr.brand === "honeywell") {
          await fetchHoneywellTvtCameras({
            ip,
            port,
            username,
            password: passwordToUse,
          });
        }

        // Optional: Handle unknown brands
        else {
          return res
            .status(400)
            .json(
              Response.userFailResp(`Unsupported brand: ${existingNvr.brand}`),
            );
        }
      }

      // 7. Update payload
      // encryptedIp is already AES-encrypted by the frontend — store it directly
      const updatePayload = {
        ip: encryptedIp,
        port,
        rtspPort,
        username,
        nvrName,
        password: encrypt(passwordToUse),
        location,
      };

      const updatedNvr = await NVR.findByIdAndUpdate(nvrId, updatePayload, {
        new: true,
      });

      // 8. If anything affecting the RTSP URL changed, update every camera
      // under this NVR on the streaming server.
      if (credentialsChanged || rtspChanged) {
        try {
          const cameras = await Camera.find({ nvrId: updatedNvr._id });
          await Promise.all(
            cameras.map(async (cam) => {
              try {
                const rtspUrl = buildRTSPUrl(updatedNvr, cam, "main");
                const uid = `${updatedNvr._id}-${cam._id}`;
                await updateCameraStream(uid, rtspUrl, undefined, updatedNvr?.userId);
              } catch (innerErr) {
                logger.error(
                  `Failed to propagate RTSP update for camera ${cam._id}`,
                  innerErr.message,
                );
              }
            }),
          );
        } catch (syncErr) {
          logger.error(
            "Failed to sync updated NVR credentials to streaming server",
            syncErr.message,
          );
        }
      }

      return res.status(200).json(
        Response.userSuccessResp("NVR updated successfully", {
          nvr: updatedNvr,
        }),
      );
    } catch (error) {
      logger.error(error);
      return res
        .status(500)
        .json(Response.errorResp("Failed to update NVR", error.message));
    }
  }

  async updateNvrChannels(req, res, _next) {
    try {
      const { id: nvrId } = req.params;

      if (!nvrId) {
        return res
          .status(400)
          .json(Response.userFailResp("NVR ID is required"));
      }

      const nvr = await NVR.findOne({ _id: nvrId, userId: req?.verified?.userData?.user_id });
      if (!nvr) {
        return res.status(404).json(Response.notFoundResp("NVR not found"));
      }

      if (isInstallerManaged(nvr) && nvr.connectionMode !== "direct") {
        return res.status(200).json(Response.userSuccessResp("Installer manages camera discovery", { nvr }));
      }

      if (nvr.connectionMode === "direct") {
        return res.status(200).json(
          Response.userSuccessResp("Direct RTSP cameras do not require NVR refresh", { nvr }),
        );
      }

      const { brand, password } = nvr;
      const handler = updateHandlers[brand?.toLowerCase()];

      if (!handler) {
        return res
          .status(400)
          .json(
            Response.userFailResp(
              "Unsupported brand",
              "NVR brand not supported for update",
            ),
          );
      }

      const decryptedPassword = decrypt(password);
      return await handler(nvr, decryptedPassword, res);
    } catch (error) {
      logger.error("Update NVR Channels Error:", error);
      return res
        .status(500)
        .json(Response.errorResp("NVR channel update failed", error.message));
    }
  }

  async testRtspConnection(rtspUrl) {
    try {
      const url = new URL(rtspUrl);
      const host = url.hostname;
      const port = url.port || 554;

      return new Promise((resolve) => {
        const socket = net.createConnection(
          { host, port, timeout: 3000 },
          () => {
            socket.destroy();
            resolve(true);
          },
        );
        socket.on("error", () => resolve(false));
        socket.on("timeout", () => {
          socket.destroy();
          resolve(false);
        });
      });
    } catch {
      return false;
    }
  }

  async deleteNvr(req, res, _next) {
    try {
      const { id } = req.params;
      if (!id) {
        return res
          .status(400)
          .json(Response.userFailResp("NVR ID is required"));
      }
      const userId = req?.verified?.userData?.user_id;
      if (!userId) {
        return res.status(403).json(Response.accessDeniedResp("An account is required to delete an NVR"));
      }

      // The web app sends the document ID and the installer sends its local ID.
      const byDocumentId = mongoose.isObjectIdOrHexString(id)
        ? await NVR.findOne({ userId, _id: id }).select("_id")
        : null;
      const nvr = byDocumentId ?? await NVR.findOne({ userId, localNvrId: id }).select("_id");

      if (!nvr) {
        return res.status(404).json(Response.notFoundResp("NVR not found"));
      }

      const effectiveAppEnv = await this.getEffectiveAppEnv(req);
      const deletedNVR = await DeleteService.deleteNVR(nvr._id, {
        appEnv: effectiveAppEnv,
      });
      if (!deletedNVR) {
        return res.status(404).json(Response.notFoundResp("NVR not found"));
      }

      // Deleting an NVR takes its cameras with it, so the added count dropped.
      emitCameraLimit({ userId });

      return res
        .status(200)
        .json(
          Response.userSuccessResp(
            "NVR and associated cameras deleted successfully",
          ),
        );
    } catch (error) {
      logger.error(error);
      return res
        .status(500)
        .json(Response.errorResp("Failed to delete NVR", error.message));
    }
  }

  async deleteAllNvrs(req, res, _next) {
    try {
      const userId = req?.verified?.userData?.user_id;
      const nvrs = await NVR.find({ userId }).select("_id");
      if (nvrs.length === 0) {
        return res
          .status(400)
          .json(Response.userFailResp("No NVRs found to delete"));
      }
      const effectiveAppEnv = await this.getEffectiveAppEnv(req);
      for (const nvr of nvrs) {
        await DeleteService.deleteNVR(nvr._id, {
          appEnv: effectiveAppEnv,
        });
      }

      return res
        .status(200)
        .json(
          Response.userSuccessResp(
            "NVRs and associated cameras deleted successfully",
          ),
        );
    } catch (error) {
      logger.error(error);
      return res
        .status(500)
        .json(Response.errorResp("Failed to delete NVRs", error.message));
    }
  }

  async getNvrById(req, res, _next) {
    try {
      const { id: nvrId } = req.params;

      const nvr = await NVR.findById(nvrId);

      if (!nvr) {
        return res.status(400).json(Response.userFailResp("NVR not found"));
      }

      res
        .status(200)
        .json(Response.userSuccessResp("NVR retrieved successfully", { nvr }));
    } catch (error) {
      logger.error(error);
      return res
        .status(400)
        .json(Response.errorResp("Failed to retrieve NVR", error.message));
    }
  }

  async getAllNvrs(req, res, _next) {
    try {
      let { user_id, adminId, memberId } = req?.verified?.userData;
      if (!memberId) {
        let adminData = await adminModel.findOne({ _id: adminId });
        user_id = adminData?.user_id;
        if (!user_id) {
          logger.error("User ID not provided in request");
          return res
            .status(400)
            .json(Response.userFailResp("Please provide user_id"));
        }
        // Extract skip and limit from query parameters, with defaults
        const skip = parseInt(req.query.skip) || 0;
        const limit = parseInt(req.query.limit) || 10;

        const nvrs = await NVR.find({ userId: user_id })
          .skip(skip)
          .limit(limit);

        const total = await NVR.countDocuments({ userId: user_id });

        return res.status(200).json(
          Response.userSuccessResp("NVRs retrieved successfully", {
            nvrs,
            total,
          }),
        );
      } else {
        let { user_id, adminId, memberId } = req?.verified?.userData;
        let authorizedNVRs = req?.verified?.authorizedChannel?.nvrIds || [];

        if (!memberId) {
          let adminData = await adminModel.findOne({ _id: adminId });
          user_id = adminData?.user_id;
          if (!user_id) {
            logger.error("User ID not provided in request");
            return res
              .status(400)
              .json(Response.userFailResp("Please provide user_id"));
          }
          // Extract skip and limit from query parameters, with defaults
          const skip = parseInt(req.query.skip) || 0;
          const limit = parseInt(req.query.limit) || 10;

          const nvrs = await NVR.find({ userId: user_id })
            .skip(skip)
            .limit(limit);

          const total = await NVR.countDocuments({ userId: user_id });

          return res.status(200).json(
            Response.userSuccessResp("NVRs retrieved successfully", {
              nvrs,
              total,
            }),
          );
        } else {
          // Extract skip and limit from query parameters, with defaults
          const skip = parseInt(req.query.skip) || 0;
          const limit = parseInt(req.query.limit) || 10;

          // Fetch NVRs with authorization check
          const nvrs = await NVR.find({
            userId: user_id,
            _id: { $in: authorizedNVRs },
          })
            .skip(skip)
            .limit(limit);

          const total = await NVR.countDocuments({
            userId: user_id,
            _id: { $in: authorizedNVRs },
          });

          return res.status(200).json(
            Response.userSuccessResp("NVRs retrieved successfully", {
              nvrs,
              total,
            }),
          );
        }
      }
    } catch (error) {
      logger.error("Error fetching all NVRs:", error);
      return res
        .status(400)
        .json(Response.errorResp("Failed to retrieve NVRs", error.message));
    }
  }
  async getNVRsWithChannels(req, res, _next) {
    try {
      let memberId = req?.verified?.userData?.memberId;
      let authorizedChannels = req?.verified?.authorizedChannel?.channels || [];
      let authorizedNVRs = req?.verified?.authorizedChannel?.nvrIds || [];
      if (memberId) {
        const settingType = req?.query?.settingType;
        if (!settingType) {
          logger.error("Setting type not provided in request");
          return res
            .status(400)
            .json(Response.userFailResp("Please provide settingType"));
        }
        let { user_id, adminId } = req?.verified?.userData;
        let adminData = await adminModel.findOne({ _id: adminId });
        user_id = adminData?.user_id;

        // Get all NVRs for the user
        const nvrs = await NVR.find({
          userId: user_id,
          _id: { $in: authorizedNVRs },
        })
          .select("nvrName")
          .lean();
        // Get all channels for the user
        const channels = await Channel.find({
          userId: user_id,
          _id: { $in: authorizedChannels },
        })
          .select("name nvrId detections")
          .lean();

        // Group channels by NVR ID
        const channelsByNvr = channels.reduce((acc, channel) => {
          const nvrId = channel.nvrId?.toString();
          const detections = channel?.detections || {};
          if (!acc[nvrId]) acc[nvrId] = [];
          acc[nvrId].push({
            _id: channel._id,
            name: channel.name,
            hasSetting:
              detections.hasOwnProperty(settingType) &&
              detections[settingType]?.enabled
                ? true
                : false,
          });
          return acc;
        }, {});

        // Combine each NVR with its channels
        const result = nvrs.map((nvr) => ({
          _id: nvr._id,
          name: nvr.nvrName,
          channels: channelsByNvr[nvr._id.toString()] || [],
        }));

        return res.status(200).json(
          Response.userSuccessResp("NVRs with channels fetched successfully", {
            nvrs: result,
          }),
        );
      }
      const settingType = req?.query?.settingType;
      if (!settingType) {
        logger.error("Setting type not provided in request");
        return res
          .status(400)
          .json(Response.userFailResp("Please provide settingType"));
      }
      let { user_id, adminId } = req?.verified?.userData;
      let adminData = await adminModel.findOne({ _id: adminId });
      user_id = adminData?.user_id;

      // Get all NVRs for the user
      const nvrs = await NVR.find({ userId: user_id }).select("nvrName").lean();

      // Get all channels for the user
      const channels = await Channel.find({ userId: user_id })
        .setOptions({ includeInactive: true })
        .select("name nvrId detections")
        .lean();

      // Group channels by NVR ID
      const channelsByNvr = channels.reduce((acc, channel) => {
        const nvrId = channel.nvrId?.toString();
        const detections = channel?.detections || {};
        if (!acc[nvrId]) acc[nvrId] = [];
        acc[nvrId].push({
          _id: channel._id,
          name: channel.name,
          hasSetting:
            detections.hasOwnProperty(settingType) &&
            detections[settingType]?.enabled
              ? true
              : false,
        });
        return acc;
      }, {});

      // Combine each NVR with its channels
      const result = nvrs.map((nvr) => ({
        _id: nvr._id,
        name: nvr.nvrName,
        channels: channelsByNvr[nvr._id.toString()] || [],
      }));

      return res.status(200).json(
        Response.userSuccessResp("NVRs with channels fetched successfully", {
          nvrs: result,
        }),
      );
    } catch (error) {
      logger.error("Error fetching NVRs with channels:", error);
      return res
        .status(400)
        .json(
          Response.errorResp(
            "Failed to retrieve NVRs with channels",
            error.message,
          ),
        );
    }
  }

  async allNvrs(req, res, _next) {
    try {
      const filter = req.verified?.apiKey ? { userId: String(req.verified.userData.user_id) } : {};
      const nvrs = await NVR.find(filter).select("_id");

      let total = 0;
      if (nvrs.length > 0) total = nvrs.length;

      return res.status(200).json(
        Response.userSuccessResp("NVRs retrieved successfully", {
          nvrs,
          total,
        }),
      );
    } catch (error) {
      logger.error("Error fetching all NVRs:", error);
      return res
        .status(400)
        .json(Response.errorResp("Failed to retrieve NVRs", error.message));
    }
  }
  async getNVRLocations(req, res, _next) {
    try {
      let authorizedLocations =
        req?.verified?.authorizedChannel?.locations || [];
      let memberId = req?.verified?.userData?.memberId;
      const user_id = req?.verified?.userData?.user_id;
      if (!user_id) {
        logger.error("User ID not provided in request");
        return res
          .status(400)
          .json(Response.userFailResp("Please provide user_id"));
      }

      const locations = await NVR.distinct("location", { userId: user_id });

      if (memberId) {
        // ✅ Filter only authorized locations
        const filteredLocations = locations.filter((loc) =>
          authorizedLocations.includes(loc),
        );

        return res.status(200).json(
          Response.userSuccessResp("NVR locations retrieved successfully", {
            locations: filteredLocations,
          }),
        );
      }

      return res.status(200).json(
        Response.userSuccessResp("NVR locations retrieved successfully", {
          locations,
        }),
      );
    } catch (error) {
      logger.error("Error fetching NVR locations:", error);
      return res
        .status(400)
        .json(
          Response.errorResp("Failed to retrieve NVR locations", error.message),
        );
    }
  }

  async registerAndFetchCameras(req, res, _next) {
    try {
      const { error, value } = NVRValidation.registerNVR(req.body);
      if (error) {
        return res
          .status(400)
          .json(Response.userFailResp("Validation Failed", error.message));
      }

      const { brand, ip, port, username, password, rtspPort, nvrName, location } = value;
      const user_id = req?.verified?.userData?.user_id;

      // Check if NVR already exists by querying all NVRs and comparing
      const allNvrs = await NVR.find({ userId: user_id, port });
      let existingNvr = null;

      for (const nvr of allNvrs) {
        try {
          const decryptedIp = nvr.ip ? decrypt(nvr.ip) : null;
          if (decryptedIp === ip) {
            existingNvr = nvr;
            break;
          }
        } catch {
          // skip NVRs with unreadable ip
        }
      }

      // Authenticate and fetch available cameras from device
      const camerasData = await this._fetchCamerasFromNvr(brand, ip, port, username, password);
      if (camerasData.error) {
        return res.status(400).json(
          Response.userFailResp("NVR Authentication failed", camerasData.error),
        );
      }

      if (existingNvr) {
        // NVR exists - show all available cameras + mark which ones are already added.
        // includeInactive: cameras saved but not yet selected (isAdded: false) still
        // need their dbId, or the UI can't preview them.
        const savedCameras = await Camera.find({ nvrId: existingNvr._id })
          .setOptions({ includeInactive: true });
        const savedByChannel = new Map(savedCameras.map((c) => [channelKey(c), c]));

        const camerasWithStatus = camerasData.cameras.map((cam) => {
          const saved = savedByChannel.get(channelKey(cam));
          return { ...cam, isAdded: !!saved?.isAdded, dbId: saved?._id ?? null };
        });

        // Re-register saved cameras' streams — a camera whose first registration
        // failed (e.g. a broken brand URL) otherwise never gets a preview stream.
        // Idempotent upsert on the same uid; fire-and-forget like editNvrCameras.
        savedCameras.forEach((cam) => {
          try {
            const rtspUrl = buildRTSPUrl(existingNvr, cam, "main");
            registerCameraStream(`${existingNvr._id}-${cam._id}`, rtspUrl, existingNvr.userId);
          } catch (streamError) {
            logger.error(`Failed to re-register stream for camera ${cam._id}:`, streamError);
          }
        });

        return res.status(200).json(
          Response.userSuccessResp("Cameras retrieved successfully", {
            nvr: existingNvr,
            cameras: camerasWithStatus,
            isNew: false,
          }),
        );
      }

      // Tiandy NVR password fields are capped at 15 chars — store trimmed value so RTSP URLs authenticate correctly
      const normalizedBrand = brand.toLowerCase();
      const storedPassword = normalizedBrand === "tiandy" ? password.slice(0, 15) : password;

      // Save NVR
      const savedNvr = await NVR.create({
        userId: user_id,
        ip,
        username,
        password: storedPassword,
        port,
        rtspPort,
        nvrName,
        brand: normalizedBrand,
        deviceName: camerasData.deviceInfo?.deviceName || "",
        model: camerasData.deviceInfo?.model || "",
        serialNumber: camerasData.deviceInfo?.serialNumber || "",
        macAddress: camerasData.deviceInfo?.macAddress || "",
        firmwareVersion: camerasData.deviceInfo?.firmwareVersion || "",
        deviceType: camerasData.deviceInfo?.deviceType || "",
        location: location?.toLowerCase()  || "",
        cameraCount: 0,
      });

      // Save all fetched cameras
      const savedCameras = [];
      for (const cam of camerasData.cameras) {
        const savedCam = await Camera.create({
          nvrId: savedNvr._id,
          userId: user_id,
          channelId: cam.channelId,
          name: cam.name || `Camera ${cam.channelId}`,
          ipAddress: cam.ipAddress || "",
          model: cam.model || "",
          serialNumber: cam.serialNumber || "",
          firmwareVersion: cam.firmwareVersion || "",
          streamEndpoint: cam.streamEndpoint || "",
          rtspChannels: cam.rtspChannels || [],
        });

        const registration = (async () => {
          try {
            const uid = `${savedNvr._id}-${savedCam._id}`;
            const rtspUrl = buildRTSPUrl(savedNvr, savedCam, "main");
            await registerCameraStream(uid, rtspUrl, savedNvr?.userId);
          } catch (streamError) {
            // Keep the saved camera available for retry if its preview fails.
            logger.error(`Failed to register stream for camera ${savedCam._id}:`, streamError);
          }
        })();
        // Securus camera discovery is complete even if preview registration is pending.
        if (normalizedBrand !== "securus") await registration;
        savedCameras.push(savedCam);
      }

      await NVR.findByIdAndUpdate(savedNvr._id, { cameraCount: savedCameras.length });

      const adminId = req?.verified?.userData?.adminId;
      autoSyncLocations(
        { _id: adminId },
        { user_id }
      ).catch((e) => logger.error("Post-NVR registration sync failed", e));

      return res.status(201).json(
        Response.userSuccessResp("NVR registered and cameras fetched successfully", {
          nvr: { ...savedNvr._doc, cameraCount: savedCameras.length },
          cameras: savedCameras,
          isNew: true,
        }),
      );
    } catch (error) {
      logger.error("Register and Fetch Cameras Error:", error);
      // Handle duplicate key error
      if (error.message.includes("E11000")) {
        return res.status(400).json(
          Response.userFailResp("NVR already exists", "This NVR is already registered"),
        );
      }
      return res
        .status(500)
        .json(Response.errorResp("Failed to register and fetch cameras", error.message));
    }
  }

  async createDirectNvr(req, res, _next) {
    try {
      const effectiveAppEnv = await this.getEffectiveAppEnv(req);
      if (effectiveAppEnv !== "cloud") {
        return res.status(400).json(Response.userFailResp("Direct RTSP is only available in cloud mode"));
      }

      const { error, value } = NVRValidation.directNVR(req.body);
      if (error) {
        return res.status(400).json(Response.userFailResp("Validation Failed", error.message));
      }

      const userId = String(req?.verified?.userData?.user_id || "");
      if (!userId) return res.status(400).json(Response.userFailResp("Please provide user_id"));

      const capacity = await this.getCameraCapacity(userId);
      if (value.cameras.length > capacity.remaining) {
        return rejectDirectCameraLimit(res, value.cameras.length, capacity);
      }

      const dummyId = new mongoose.Types.ObjectId().toString();
      const nvr = await NVR.create({
        userId,
        nvrName: value.nvrName,
        location: value.location.toLowerCase(),
        brand: value.brand,
        connectionMode: "direct",
        ip: `direct-${dummyId}.invalid`,
        port: 80,
        rtspPort: 554,
        username: "direct",
        password: dummyId,
        deviceName: value.nvrName,
        cameraCount: 0,
      });

      const cameras = [];
      for (const [index, input] of value.cameras.entries()) {
        const camera = await Camera.create({
          userId,
          nvrId: nvr._id,
          channelId: String(index + 1),
          name: input.name,
          streamEndpoint: "/direct",
          rtspChannels: [],
          manualRtspUrl: input.rtspUrl,
          isAdded: true,
        });
        await registerCameraStream(`${nvr._id}-${camera._id}`, input.rtspUrl, userId);
        cameras.push(camera);
      }

      await NVR.findByIdAndUpdate(nvr._id, { cameraCount: cameras.length });
      emitCameraLimit({ userId });
      autoSyncLocations(
        { _id: req?.verified?.userData?.adminId },
        { user_id: userId },
      ).catch((e) => logger.error("Post-direct-NVR sync failed", e));

      return res.status(201).json(
        Response.userSuccessResp("Direct RTSP cameras registered successfully", {
          nvr: { ...nvr.toObject(), cameraCount: cameras.length },
          cameras: cameras.map(directCameraView),
        }),
      );
    } catch (error) {
      logger.error("Create Direct RTSP NVR Error:", error);
      return res.status(500).json(Response.errorResp("Direct RTSP registration failed", error.message));
    }
  }

  async updateDirectNvr(req, res, _next) {
    try {
      const effectiveAppEnv = await this.getEffectiveAppEnv(req);
      if (effectiveAppEnv !== "cloud") {
        return res.status(400).json(Response.userFailResp("Direct RTSP is only available in cloud mode"));
      }

      const { error, value } = NVRValidation.directNVR(req.body);
      if (error) {
        return res.status(400).json(Response.userFailResp("Validation Failed", error.message));
      }

      const userId = String(req?.verified?.userData?.user_id || "");
      const nvr = await NVR.findOne({
        _id: req.params.id,
        userId,
        connectionMode: "direct",
      });
      if (!nvr) return res.status(404).json(Response.notFoundResp("Direct RTSP NVR not found"));

      const existing = await Camera.find({ nvrId: nvr._id }).select("+manualRtspUrl")
        .setOptions({ includeInactive: true });
      const byId = new Map(existing.map((camera) => [String(camera._id), camera]));
      const requestedIds = value.cameras.filter((camera) => camera._id).map((camera) => camera._id);
      if (new Set(requestedIds).size !== requestedIds.length || requestedIds.some((id) => !byId.has(id))) {
        return res.status(400).json(Response.userFailResp("One or more cameras do not belong to this NVR"));
      }

      const newInputs = value.cameras.filter((camera) => !camera._id);
      const removedCameras = existing.filter((camera) => !requestedIds.includes(String(camera._id)));
      const removedIds = removedCameras.map((camera) => camera._id);
      if (removedIds.length) {
        await Camera.deleteMany({ _id: { $in: removedIds }, nvrId: nvr._id });
        const account = await resolveDeletionAccount(nvr.userId);
        for (const camera of removedCameras) await logDeviceDeletion("Camera", camera, account);
      }
      const capacity = await this.getCameraCapacity(userId);
      if (newInputs.length > capacity.remaining) {
        return rejectDirectCameraLimit(res, newInputs.length, capacity);
      }

      let nextChannelId = existing.reduce(
        (max, camera) => Math.max(max, Number.parseInt(camera.channelId, 10) || 0),
        0,
      );
      const cameras = [];
      for (const input of value.cameras) {
        if (input._id) {
          const camera = byId.get(input._id);
          camera.name = input.name;
          if (input.rtspUrl) camera.manualRtspUrl = input.rtspUrl;
          await camera.save();
          if (input.rtspUrl) {
            const uid = `${nvr._id}-${camera._id}`;
            const updated = await updateCameraStream(uid, input.rtspUrl, undefined, userId);
            if (!updated) await registerCameraStream(uid, input.rtspUrl, userId);
          }
          cameras.push(camera);
          continue;
        }

        nextChannelId += 1;
        const camera = await Camera.create({
          userId,
          nvrId: nvr._id,
          channelId: String(nextChannelId),
          name: input.name,
          streamEndpoint: "/direct",
          rtspChannels: [],
          manualRtspUrl: input.rtspUrl,
          isAdded: true,
        });
        await registerCameraStream(`${nvr._id}-${camera._id}`, input.rtspUrl, userId);
        cameras.push(camera);
      }

      nvr.nvrName = value.nvrName;
      nvr.location = value.location.toLowerCase();
      nvr.brand = value.brand;
      nvr.cameraCount = await Camera.countDocuments({ nvrId: nvr._id, isAdded: true });
      await nvr.save();
      emitCameraLimit({ userId });

      return res.status(200).json(
        Response.userSuccessResp("Direct RTSP cameras updated successfully", {
          nvr,
          cameras: cameras.map(directCameraView),
        }),
      );
    } catch (error) {
      logger.error("Update Direct RTSP NVR Error:", error);
      return res.status(500).json(Response.errorResp("Direct RTSP update failed", error.message));
    }
  }

  async _fetchCamerasFromNvr(brand, ip, port, username, password) {
    try {
      const client = new DigestFetch(username, password);

      if (brand.toLowerCase() === "hikvision" || brand.toLowerCase() === "prama") {
        // Prama is rebranded Hikvision firmware: identical endpoints and XML,
        // but newer builds serve them under /pramaAPI/ (see isapiPrefix).
        // RTSP paths are unchanged.
        const api = await isapiPrefix(client, `http://${ip}:${port}`, brand);
        const deviceInfoRes = await client.fetch(
          `http://${ip}:${port}/${api}/System/deviceInfo`
        );
        if (!deviceInfoRes.ok) {
          return {
            error: `Failed to authenticate with ${brand.toLowerCase() === "prama" ? "Prama" : "Hikvision"} NVR ` +
              `(HTTP ${deviceInfoRes.status}) — check the HTTP port and credentials`,
          };
        }

        const deviceInfoXml = await deviceInfoRes.text();
        const deviceInfoData = await parseXml(deviceInfoXml);
        const deviceInfo = deviceInfoData?.DeviceInfo;

        // Hikvision list endpoints page at ~50 results; without paging, cameras
        // on higher channels (e.g. a 64ch NVR) are silently dropped. Loop with
        // searchResultPosition/maxResults until a short page comes back.
        // ponytail: page size 50 (Hikvision's common cap); it clamps larger values itself.
        const fetchAllPaged = async (path, listKey, itemKey) => {
          const pageSize = 1000;
          const all = [];
          for (let pos = 0; ; pos += pageSize) {
            const res = await client.fetch(
              `http://${ip}:${port}${path}?searchResultPosition=${pos}&maxResults=${pageSize}`
            );
            if (!res.ok) break;
            const data = await parseXml(await res.text());
            const raw = data?.[listKey]?.[itemKey];
            const page = Array.isArray(raw) ? raw : raw ? [raw] : [];
            all.push(...page);
            if (page.length < pageSize) break;
          }
          return all;
        };

        const channels = await fetchAllPaged(
          `/${api}/ContentMgmt/InputProxy/channels`,
          "InputProxyChannelList",
          "InputProxyChannel"
        );

        const statusPath = `/${api}/ContentMgmt/InputProxy/channels/status`;
        let statuses = [];
        // Hikvision can expose an input channel before its proxy stream ID.
        // Never build/register a URL ending in `/Streaming/Channels/`.
        for (let attempt = 0; attempt < 3; attempt++) {
          statuses = await fetchAllPaged(
            statusPath,
            "InputProxyChannelStatusList",
            "InputProxyChannelStatus"
          );
          const missingStreamId = channels.some((ch) => {
            const status = statuses.find((s) => s.id === ch.id);
            const ids = status?.streamingProxyChannelIdList?.streamingProxyChannelId;
            return !ids || (Array.isArray(ids) ? ids.length === 0 : !ids);
          });
          if (!missingStreamId) break;
          if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 750));
        }

        const streamingChannels = await fetchAllPaged(
          `/${api}/Streaming/channels`,
          "StreamingChannelList",
          "StreamingChannel"
        );

        const streamResolutionMap = {};
        for (const stream of streamingChannels) {
          const id = stream?.id;
          const width = stream?.Video?.videoResolutionWidth;
          const height = stream?.Video?.videoResolutionHeight;
          if (id && width && height) {
            streamResolutionMap[id] = {
              width: parseInt(width, 10),
              height: parseInt(height, 10),
            };
          }
        }

        const cameraList = [];
        for (const ch of channels) {
          const chId = ch.id;
          const status = statuses.find((s) => s.id === chId);
          const rawStreamIds =
            status?.streamingProxyChannelIdList?.streamingProxyChannelId || [];
          const streamIds = (Array.isArray(rawStreamIds) ? rawStreamIds : [rawStreamIds]).filter(Boolean);
          const streamError = !streamIds.length
            ? `Hikvision did not return an RTSP stream channel for camera ${chId}. Please retry discovery.`
            : null;

          const rtspChannels = streamIds.map((id) => ({
            id,
            resolution: streamResolutionMap[id] || { width: 0, height: 0 },
          }));

          cameraList.push({
            channelId: chId,
            rtspChannels,
            status: streamError ? "unavailable" : "available",
            error: streamError,
            name: ch?.name || `Camera ${chId}`,
            ipAddress: ch?.sourceInputPortDescriptor?.ipAddress || "",
            model: ch?.sourceInputPortDescriptor?.model || "",
            serialNumber: ch?.sourceInputPortDescriptor?.serialNumber || "",
            firmwareVersion: ch?.sourceInputPortDescriptor?.firmwareVersion || "",
            streamEndpoint: "/Streaming/Channels/",
          });
        }

        return {
          deviceInfo,
          cameras: cameraList,
        };
      } else if (brand.toLowerCase() === "cpplus") {
        // Helper function to parse CP Plus plain text response
        const parseCPPlusResponse = (text) => {
          const lines = text.split("\n");
          const result = {};
          lines.forEach((line) => {
            const trimmed = line.trim();
            if (trimmed && trimmed.includes("=")) {
              const [key, ...valueParts] = trimmed.split("=");
              const value = valueParts.join("=");
              result[key.trim()] = value.trim();
            }
          });
          return result;
        };

        // Helper to group array properties from CP Plus response
        const groupArrayProperties = (data, prefix) => {
          const groups = {};
          Object.keys(data).forEach((key) => {
            if (key.startsWith(prefix)) {
              const match = key.match(/\[(\d+)\](?:\[(\d+)\])?\.?(.+)?/);
              if (match) {
                const index1 = match[1];
                const index2 = match[2];
                const property = match[3];
                const groupKey = index2 ? `${index1}_${index2}` : index1;
                if (!groups[groupKey]) {
                  groups[groupKey] = {
                    channel: index1,
                    stream: index2,
                  };
                }
                if (property) {
                  groups[groupKey][property] = data[key];
                }
              }
            }
          });
          return Object.values(groups);
        };

        const deviceInfoRes = await client.fetch(
          `http://${ip}:${port}/cgi-bin/magicBox.cgi?action=getSystemInfo`
        );

        if (!deviceInfoRes.ok) {
          return { error: "Failed to authenticate with CP Plus NVR" };
        }

        const deviceInfoText = await deviceInfoRes.text();
        const deviceInfoData = parseCPPlusResponse(deviceInfoText);

        const deviceInfo = {
          deviceName:
            deviceInfoData["deviceName"] ||
            deviceInfoData["DeviceName"] ||
            "",
          model:
            deviceInfoData["deviceModel"] ||
            deviceInfoData["DeviceType"] ||
            "",
          serialNumber:
            deviceInfoData["serialNumber"] || deviceInfoData["SerialNo"] || "",
          macAddress:
            deviceInfoData["macAddress"] || deviceInfoData["MacAddress"] || "",
          firmwareVersion:
            deviceInfoData["softwareVersion"] ||
            deviceInfoData["SoftwareVersion"] ||
            "",
          deviceType:
            deviceInfoData["deviceClass"] ||
            deviceInfoData["DeviceClass"] ||
            "",
        };

        // Get channel titles
        const channelTitlesRes = await client.fetch(
          `http://${ip}:${port}/cgi-bin/configManager.cgi?action=getConfig&name=ChannelTitle`
        );
        const channelTitlesText = await channelTitlesRes.text();
        const channelTitlesData = parseCPPlusResponse(channelTitlesText);

        const channelNames = {};
        Object.keys(channelTitlesData).forEach((key) => {
          const match = key.match(/table\.ChannelTitle\[(\d+)\]\.Name/);
          if (match) {
            const channelIdx = match[1];
            channelNames[channelIdx] = channelTitlesData[key];
          }
        });

        // Get channels
        const channelsRes = await client.fetch(
          `http://${ip}:${port}/cgi-bin/configManager.cgi?action=getConfig&name=VideoInOptions`
        );
        const channelsText = await channelsRes.text();
        const channelsData = parseCPPlusResponse(channelsText);
        const channelGroups = groupArrayProperties(
          channelsData,
          "table.VideoInOptions["
        );

        // Get encode config
        const encodeRes = await client.fetch(
          `http://${ip}:${port}/cgi-bin/configManager.cgi?action=getConfig&name=Encode`
        );
        const encodeText = await encodeRes.text();
        const encodeData = parseCPPlusResponse(encodeText);

        const encodeGroups = {};
        Object.keys(encodeData).forEach((key) => {
          const match = key.match(
            /table\.Encode\[(\d+)\]\.(MainFormat|ExtraFormat)\[(\d+)\]\.Video\.(Width|Height|Compression|BitRate|FPS)/
          );

          if (match) {
            const channelIdx = match[1];
            const streamType = match[2];
            const streamIdx = match[3];
            const property = match[4];

            const streamKey = `${channelIdx}_${streamType}_${streamIdx}`;

            if (!encodeGroups[streamKey]) {
              encodeGroups[streamKey] = {
                channel: channelIdx,
                streamType,
                streamIdx,
                id: `${parseInt(channelIdx) + 1}${
                  streamType === "MainFormat" ? "01" : "02"
                }`,
              };
            }

            if (property === "Width") {
              encodeGroups[streamKey].width = parseInt(encodeData[key], 10);
            } else if (property === "Height") {
              encodeGroups[streamKey].height = parseInt(encodeData[key], 10);
            }
          }
        });

        const cameraList = [];
        for (const chGroup of channelGroups) {
          const chId = chGroup.channel;

          const channelStreams = Object.values(encodeGroups).filter(
            (stream) => stream.channel === chId && stream.width && stream.height
          );

          const rtspChannels = channelStreams.map((stream) => ({
            id: stream.id,
            resolution: {
              width: stream.width || 0,
              height: stream.height || 0,
            },
          }));

          const cameraName =
            channelNames[chId] ||
            chGroup.Alias ||
            chGroup.Name ||
            `Camera ${parseInt(chId) + 1}`;

          cameraList.push({
            channelId: (parseInt(chId) + 1).toString(),
            rtspChannels,
            name: cameraName,
            ipAddress: chGroup?.IPAddress || "",
            model: chGroup?.Model || "",
            serialNumber: chGroup?.SerialNumber || "",
            firmwareVersion: chGroup?.FirmwareVersion || "",
            streamEndpoint: "/cam/realmonitor",
          });
        }

        return {
          deviceInfo,
          cameras: cameraList,
        };
      } else if (brand.toLowerCase() === "dahua") {
        // Dahua: dedicated, SEPARATE brand implementation (not shared with CP-Plus).
        // Same Dahua CGI endpoints, but the HTTP Digest handshake is done manually
        // over axios. Native fetch/undici (what DigestFetch uses) HANGS inside the
        // long-running busy app; axios (the app's standard HTTP client) does not.
        const { createHash, randomBytes } = await import("crypto");
        const md5 = (s) => createHash("md5").update(s).digest("hex");

        // Digest-authenticated GET returning { ok, status, text() } (fetch-like).
        const dahuaGet = async (url, ms = 10000) => {
          const u = new URL(url);
          const uri = u.pathname + u.search;
          const doGet = (headers) =>
            axios.get(url, {
              headers,
              timeout: ms,
              validateStatus: (st) => st === 401 || (st >= 200 && st < 300),
              responseType: "text",
              transformResponse: [(d) => d],
            });
          const first = await doGet({});
          if (first.status !== 401) {
            return { ok: first.status >= 200 && first.status < 300, status: first.status, text: async () => first.data };
          }
          const w = first.headers["www-authenticate"] || "";
          const pick = (k) => (w.match(new RegExp(k + '="?([^",]+)"?')) || [])[1] || "";
          const realm = pick("realm"), nonce = pick("nonce"), qop = pick("qop"), opaque = pick("opaque");
          const cnonce = randomBytes(8).toString("hex");
          const nc = "00000001";
          const ha1 = md5(username + ":" + realm + ":" + password);
          const ha2 = md5("GET:" + uri);
          const response = qop
            ? md5(ha1 + ":" + nonce + ":" + nc + ":" + cnonce + ":" + qop + ":" + ha2)
            : md5(ha1 + ":" + nonce + ":" + ha2);
          let auth = 'Digest username="' + username + '", realm="' + realm + '", nonce="' + nonce + '", uri="' + uri + '", response="' + response + '"';
          if (qop) auth += ", qop=" + qop + ", nc=" + nc + ', cnonce="' + cnonce + '"';
          if (opaque) auth += ', opaque="' + opaque + '"';
          const second = await doGet({ Authorization: auth });
          return { ok: second.status >= 200 && second.status < 300, status: second.status, text: async () => second.data };
        };

        // Parse Dahua "table.X=Y" plain-text response into a flat object.
        const parseDahuaResponse = (text) => {
          const result = {};
          text.split("\n").forEach((line) => {
            const trimmed = line.trim();
            if (trimmed && trimmed.includes("=")) {
              const [key, ...valueParts] = trimmed.split("=");
              result[key.trim()] = valueParts.join("=").trim();
            }
          });
          return result;
        };

        const groupDahuaArray = (data, prefix) => {
          const groups = {};
          Object.keys(data).forEach((key) => {
            if (key.startsWith(prefix)) {
              const match = key.match(/\[(\d+)\](?:\[(\d+)\])?\.?(.+)?/);
              if (match) {
                const index1 = match[1];
                const index2 = match[2];
                const property = match[3];
                const groupKey = index2 ? index1 + "_" + index2 : index1;
                if (!groups[groupKey]) {
                  groups[groupKey] = { channel: index1, stream: index2 };
                }
                if (property) groups[groupKey][property] = data[key];
              }
            }
          });
          return Object.values(groups);
        };

        const deviceInfoRes = await dahuaGet(
          "http://" + ip + ":" + port + "/cgi-bin/magicBox.cgi?action=getSystemInfo"
        );
        if (!deviceInfoRes.ok) {
          return { error: "Failed to authenticate with Dahua NVR" };
        }
        const deviceInfoData = parseDahuaResponse(await deviceInfoRes.text());

        // Best-effort device type (model), separate endpoint.
        let deviceTypeData = {};
        try {
          const dtRes = await dahuaGet(
            "http://" + ip + ":" + port + "/cgi-bin/magicBox.cgi?action=getDeviceType"
          );
          if (dtRes.ok) deviceTypeData = parseDahuaResponse(await dtRes.text());
        } catch (_) { /* optional */ }

        const deviceInfo = {
          deviceName: deviceInfoData["deviceName"] || deviceInfoData["DeviceName"] || "",
          model: deviceTypeData["type"] || deviceInfoData["updateSerial"] || deviceInfoData["deviceType"] || "",
          serialNumber: deviceInfoData["serialNumber"] || deviceInfoData["SerialNo"] || "",
          macAddress: deviceInfoData["macAddress"] || deviceInfoData["MacAddress"] || "",
          firmwareVersion: deviceInfoData["softwareVersion"] || deviceInfoData["SoftwareVersion"] || deviceInfoData["processor"] || "",
          deviceType: deviceInfoData["deviceClass"] || deviceInfoData["DeviceClass"] || "",
        };

        // Channel titles
        const channelTitlesData = parseDahuaResponse(
          await (await dahuaGet("http://" + ip + ":" + port + "/cgi-bin/configManager.cgi?action=getConfig&name=ChannelTitle")).text()
        );
        const channelNames = {};
        Object.keys(channelTitlesData).forEach((key) => {
          const m = key.match(/table\.ChannelTitle\[(\d+)\]\.Name/);
          if (m) channelNames[m[1]] = channelTitlesData[key];
        });

        // Channels
        const channelsData = parseDahuaResponse(
          await (await dahuaGet("http://" + ip + ":" + port + "/cgi-bin/configManager.cgi?action=getConfig&name=VideoInOptions")).text()
        );
        const channelGroups = groupDahuaArray(channelsData, "table.VideoInOptions[");

        // Encode (resolutions)
        const encodeData = parseDahuaResponse(
          await (await dahuaGet("http://" + ip + ":" + port + "/cgi-bin/configManager.cgi?action=getConfig&name=Encode")).text()
        );
        const encodeGroups = {};
        Object.keys(encodeData).forEach((key) => {
          const m = key.match(
            /table\.Encode\[(\d+)\]\.(MainFormat|ExtraFormat)\[(\d+)\]\.Video\.(Width|Height|Compression|BitRate|FPS)/
          );
          if (m) {
            const channelIdx = m[1], streamTypeK = m[2], streamIdx = m[3], property = m[4];
            const streamKey = channelIdx + "_" + streamTypeK + "_" + streamIdx;
            if (!encodeGroups[streamKey]) {
              encodeGroups[streamKey] = {
                channel: channelIdx,
                streamType: streamTypeK,
                streamIdx,
                id: (parseInt(channelIdx) + 1) + (streamTypeK === "MainFormat" ? "01" : "02"),
              };
            }
            if (property === "Width") encodeGroups[streamKey].width = parseInt(encodeData[key], 10);
            else if (property === "Height") encodeGroups[streamKey].height = parseInt(encodeData[key], 10);
          }
        });

        const cameraList = [];
        for (const chGroup of channelGroups) {
          const chId = chGroup.channel;
          const channelStreams = Object.values(encodeGroups).filter(
            (stream) => stream.channel === chId && stream.width && stream.height
          );
          const rtspChannels = channelStreams.map((stream) => ({
            id: stream.id,
            resolution: { width: stream.width || 0, height: stream.height || 0 },
          }));
          const cameraName =
            channelNames[chId] || chGroup.Alias || chGroup.Name || ("Camera " + (parseInt(chId) + 1));
          cameraList.push({
            channelId: (parseInt(chId) + 1).toString(),
            rtspChannels,
            name: cameraName,
            ipAddress: chGroup?.IPAddress || "",
            model: chGroup?.Model || "",
            serialNumber: chGroup?.SerialNumber || "",
            firmwareVersion: chGroup?.FirmwareVersion || "",
            streamEndpoint: "/cam/realmonitor",
          });
        }

        return {
          deviceInfo,
          cameras: cameraList,
        };
      } else if (brand.toLowerCase() === "tiandy") {
        const { createHash } = await import("crypto");

        // Tiandy NVR password fields are capped at 15 chars — trim to match what NVR stored
        const effectivePassword = password.slice(0, 15);

        // Step 1: SessionCheck — public endpoint, requires If-Modified-Since: 0
        let scRes;
        try {
          scRes = await fetch(
            `http://${ip}:${port}/CGI/Security/SessionCheck?timeStamp=${Date.now()}`,
            { headers: { "If-Modified-Since": "0" }, signal: AbortSignal.timeout(10000) }
          );
        } catch (err) {
          return { error: `Tiandy SessionCheck failed — ${err.message}` };
        }
        if (!scRes.ok) return { error: "Tiandy SessionCheck failed — device unreachable" };

        const scXml = await scRes.text();
        const scExtract = (tag) => (scXml.match(new RegExp(`<${tag}>([^<]+)</${tag}>`)) || [])[1] || "";
        const session    = scExtract("session");
        const key        = scExtract("key");
        const iterations = parseInt(scExtract("iterations")) || 10;

        // Step 2: SHA256 hash chain (Tiandy GetSessionPW logic)
        let hash = createHash("sha256").update(username + effectivePassword).digest("hex").toUpperCase();
        for (let i = 0; i < iterations; i++) {
          hash = createHash("sha256").update(hash + key).digest("hex").toUpperCase();
        }

        // Step 3: POST Logon — no XML declaration (matches browser behavior)
        const loginXml = `<User><username>${username}</username><passwd>${hash}</passwd><sessionTmp>${session}</sessionTmp></User>`;
        let logonRes;
        try {
          logonRes = await fetch(
            `http://${ip}:${port}/CGI/Security/Logon?timeStamp=${Date.now()}`,
            { method: "POST", headers: { "Content-Type": "application/xml; charset=utf-8", "If-Modified-Since": "0" }, body: loginXml, signal: AbortSignal.timeout(10000) }
          );
        } catch (err) {
          return { error: `Tiandy Logon failed — ${err.message}` };
        }
        const logonXml = await logonRes.text();
        const statusValue   = (logonXml.match(/<statusValue>([^<]+)<\/statusValue>/) || [])[1];
        const sessionToken  = (logonXml.match(/<session>([^<]+)<\/session>/) || [])[1] || "";
        const passwdLeft    = (logonXml.match(/<passwdLeftValue>([^<]+)<\/passwdLeftValue>/) || [])[1];

        if (statusValue !== "200" || !sessionToken) {
          return { error: `Tiandy authentication failed (attempts left: ${passwdLeft})` };
        }

        const authHeaders = { HttpSession: sessionToken, "If-Modified-Since": "0" };

        // Step 4: Device info
        let deviceInfo = { deviceName: "", model: "", serialNumber: "", firmwareVersion: "", macAddress: "", deviceType: "NVR" };
        try {
          const devRes = await fetch(`http://${ip}:${port}/ISAPI/System/deviceInfo`, { headers: authHeaders, signal: AbortSignal.timeout(10000) });
          if (devRes.ok) {
            const devXml = await devRes.text();
            const x = (tag) => (devXml.match(new RegExp(`<${tag}>([^<]+)</${tag}>`)) || [])[1] || "";
            deviceInfo = {
              deviceName: x("deviceName"),
              model: x("model"),
              serialNumber: x("serialNumber"),
              macAddress: x("macAddress"),
              firmwareVersion: x("firmwareVersion"),
              deviceType: "NVR",
            };
          }
        } catch (_) { /* use default deviceInfo */ }

        // Step 5: Channel list
        let channels = [];
        try {
        const chRes = await fetch(`http://${ip}:${port}/ISAPI/ContentMgmt/InputProxy/channels`, { headers: authHeaders, signal: AbortSignal.timeout(10000) });
        if (chRes.ok) {
          const chXml = await chRes.text();
          const chMatches = [...chXml.matchAll(/<InputProxyChannel>([\s\S]*?)<\/InputProxyChannel>/g)];
          channels = chMatches.map((m) => {
            const cx = (tag) => (m[1].match(new RegExp(`<${tag}>([^<]+)</${tag}>`)) || [])[1] || "";
            const chNum = cx("id");
            const resolvedName = cx("channelName") || cx("name") || `Camera ${chNum}`;
            return {
              channelId: chNum,
              name: resolvedName,
              ipAddress: cx("ipAddress"),
              serialNumber: cx("serialnumber"),
              model: "",
              firmwareVersion: "",
              streamEndpoint: "/Streaming/Channels/",
              rtspChannels: [
                { id: `${chNum}_1`, resolution: { width: 0, height: 0 } },
                { id: `${chNum}_2`, resolution: { width: 0, height: 0 } },
              ],
            };
          });
        }
        } catch (_) { /* use empty channels, fallback applies below */ }

        // Fallback: 16 channels if list empty
        const cameras = channels.length > 0 ? channels : Array.from({ length: 16 }, (_, i) => {
          const ch = String(i + 1);
          return {
            channelId: ch,
            name: `Camera ${ch}`,
            ipAddress: "",
            model: "",
            serialNumber: "",
            firmwareVersion: "",
            streamEndpoint: "",
            rtspChannels: [
              { id: `${ch}_1`, resolution: { width: 0, height: 0 } },
              { id: `${ch}_2`, resolution: { width: 0, height: 0 } },
            ],
          };
        });

        return { deviceInfo, cameras };
      } else if (brand.toLowerCase() === "honeywell") {
        return await fetchHoneywellTvtCameras({ ip, port, username, password });
      } else if (brand.toLowerCase() === "uniview") {
        return await fetchUniviewCameras({ ip, port, username, password });
      } else if (brand.toLowerCase() === "securus") {
        // XiongMai Sofia DVR/NVR — three sources: ONVIF (port 8899) + DVRIP (port 34567) + HTML
        const { createHash } = await import("crypto");
        const dvripPort = 34567;
        const onvifPort = 8899;

        // Sofia password hash: pairwise MD5-byte sums mapped to base62
        const sofiaPwdHash = (pwd) => {
          const md5 = createHash("md5").update(pwd).digest();
          const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
          let h = "";
          for (let i = 0; i < 16; i += 2) h += alphabet[(md5[i] + md5[i + 1]) % 62];
          return h;
        };

        const buildPacket = (sessionId, seq, msgId, jsonBody) => {
          const body = Buffer.from(jsonBody + "\n\0", "utf8");
          const hdr = Buffer.alloc(20);
          hdr[0] = 0xff;
          hdr.writeUInt32LE(sessionId, 4);
          hdr.writeUInt32LE(seq, 8);
          hdr.writeUInt16LE(msgId, 14);
          hdr.writeUInt32LE(body.length, 16);
          return Buffer.concat([hdr, body]);
        };

        // Step 1: ONVIF GetDeviceInformation on port 8899 (no auth required on XiongMai)
        let onvifDeviceInfo = {};
        try {
          const soapBody = `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><tds:GetDeviceInformation xmlns:tds="http://www.onvif.org/ver10/device/wsdl"/></s:Body></s:Envelope>`;
          const onvifRes = await fetch(`http://${ip}:${onvifPort}/onvif/device_service`, {
            method: "POST",
            headers: { "Content-Type": "application/soap+xml; charset=utf-8" },
            body: soapBody,
            signal: AbortSignal.timeout(5000),
          });
          if (onvifRes.ok) {
            const xml = await onvifRes.text();
            const tag = (t) => xml.match(new RegExp(`<[^:>]*:?${t}>([^<]+)<`))?.[1]?.trim() || "";
            onvifDeviceInfo = {
              manufacturer:    tag("Manufacturer"),
              model:           tag("Model"),
              firmwareVersion: tag("FirmwareVersion"),
              serialNumber:    tag("SerialNumber"),
              hardwareId:      tag("HardwareId"),
            };
          }
        } catch (_) { /* ONVIF port not reachable */ }

        // Step 2: DVRIP login → ConfigGet "IPCamera" (per-channel IP camera info for NVRs)
        //         + SystemInfo query as fallback for device metadata
        const dvripResult = await new Promise((resolve) => {
          const sock = net.createConnection({ host: ip, port: dvripPort, timeout: 10000 });
          let buf = Buffer.alloc(0);
          let seq = 0;
          let sessionId = 0;
          let loginDone = false;
          const result = { ipcChannels: [] };
          let timer = null;

          const finish = () => { clearTimeout(timer); sock.destroy(); resolve(result); };

          sock.on("connect", () => {
            sock.write(buildPacket(0, seq++, 1000, JSON.stringify({
              EncryptType: "MD5", LoginType: "DVRIP",
              PassWord: sofiaPwdHash(password), UserName: username,
            })));
          });

          sock.on("data", (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            while (buf.length >= 20) {
              const dataLen = buf.readUInt32LE(16);
              if (buf.length < 20 + dataLen) break;
              const pktMsgId = buf.readUInt16LE(14);
              sessionId = buf.readUInt32LE(4);
              const rawBody = buf.slice(20, 20 + dataLen);
              buf = buf.slice(20 + dataLen);

              if (pktMsgId === 1001 && !loginDone) {
                // Login response — binary: first 4 bytes = 0 means success
                const binaryRet = rawBody.length >= 4 ? rawBody.readUInt32LE(0) : -1;
                if (binaryRet !== 0) return finish(); // wrong credentials, resolve empty
                loginDone = true;
                const sidHex = "0x" + sessionId.toString(16).padStart(8, "0").toUpperCase();
                // ConfigGet IPCamera — returns per-channel IP, port, credentials for NVR IP cameras
                sock.write(buildPacket(sessionId, seq++, 1042, JSON.stringify({ Name: "IPCamera", SessionID: sidHex })));
                // SystemInfo as fallback for device metadata
                sock.write(buildPacket(sessionId, seq++, 1020, JSON.stringify({ Name: "SystemInfo", SessionID: sidHex })));
                timer = setTimeout(finish, 4000);
              } else if (pktMsgId === 1043) {
                // ConfigGet response — try JSON (some firmware) else log ASCII for debugging
                try {
                  const parsed = JSON.parse(rawBody.toString("utf8").replace(/\0/g, "").trim());
                  if (Array.isArray(parsed.IPCamera)) result.ipcChannels = parsed.IPCamera;
                  else if (Array.isArray(parsed)) result.ipcChannels = parsed;
                } catch (_) {
                  const ascii = rawBody.toString("latin1").replace(/[^\x20-\x7e]/g, "|");
                  console.log(`ConfigGet binary response (${dataLen}B): ${ascii.substring(0, 300)}`);
                }
              } else if (pktMsgId === 1021) {
                // SystemInfo response — try JSON
                try { Object.assign(result, JSON.parse(rawBody.toString("utf8").replace(/\0/g, "").trim())); } catch (_) {}
              }
            }
          });

          sock.on("timeout", () => finish());
          sock.on("error", () => finish());
        });

        // Step 3: HTML page — channel count + fallback device info from embedded JS vars.
        // No default count: guessing 4 turned a wrong/closed HTTP port into 4 fake
        // cameras that streamed whatever device owned the RTSP port.
        let channelCount = 0;
        let htmlDeviceInfo = {};
        try {
          const htmlRes = await fetch(`http://${ip}:${port}/`, { signal: AbortSignal.timeout(5000) });
          if (htmlRes.ok) {
            const html = await htmlRes.text();
            const chMatch = html.match(/g_channelNum\s*=\s*(\d+)/);
            if (chMatch) channelCount = parseInt(chMatch[1]);
            const extract = (re) => { const m = html.match(re); return m ? m[1].trim() : ""; };
            const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
            htmlDeviceInfo = {
              model:           extract(/g_devType\s*=\s*["']([^"']+)["']/) || (titleMatch ? titleMatch[1].trim() : ""),
              serialNumber:    extract(/g_serialNo\s*=\s*["']([^"']+)["']/),
              firmwareVersion: extract(/g_softVersion\s*=\s*["']([^"']+)["']/),
              macAddress:      extract(/g_macAddr\s*=\s*["']([^"']+)["']/),
            };
          }
        } catch (_) { /* unreachable, or not an HTTP port (e.g. the RTSP port) */ }

        // DVRIP is no fallback on its own: on some firmware it answers identically
        // for right and wrong passwords and returns no channel list.
        if (!channelCount) channelCount = dvripResult.ipcChannels.length;
        if (!channelCount) {
          return {
            error: `Could not read the channel list from the Securus device at ${ip}:${port}. ` +
              "Check that the HTTP port is the device's web port and is reachable from the internet.",
          };
        }

        // Merge device info: ONVIF (most reliable) > DVRIP SystemInfo > HTML vars
        const deviceInfo = {
          deviceName:      onvifDeviceInfo.manufacturer   || dvripResult.DeviceName      || "",
          model:           onvifDeviceInfo.model          || dvripResult.HardWare        || htmlDeviceInfo.model          || "",
          serialNumber:    onvifDeviceInfo.serialNumber   || dvripResult.SerialNo        || htmlDeviceInfo.serialNumber   || "",
          firmwareVersion: onvifDeviceInfo.firmwareVersion|| dvripResult.SoftWareVersion || htmlDeviceInfo.firmwareVersion|| "",
          macAddress:                                        dvripResult.MACAddress       || htmlDeviceInfo.macAddress     || "",
          deviceType: "DVR",
        };

        // Build camera list — use IPC channel data if available (NVR), else generic (analog DVR)
        const cameras = Array.from({ length: channelCount }, (_, i) => {
          const ch = String(i + 1);
          const ipc = dvripResult.ipcChannels[i] || {};
          return {
            channelId: ch,
            name:      ipc.Name || ipc.ChannelName || `Camera ${ch}`,
            ipAddress: ipc.IPCAddress || ipc.IPAddress || "",
            model:     ipc.DeviceType || "",
            serialNumber: "",
            firmwareVersion: "",
            streamEndpoint: "",
            rtspChannels: [
              { id: `${ch}_0`, resolution: { width: 0, height: 0 } },
              { id: `${ch}_1`, resolution: { width: 0, height: 0 } },
            ],
          };
        });

        return { deviceInfo, cameras };
      } else if (brand.toLowerCase() === "hanwha") {
        return {
          error:
            "Hanwha Vision discovery is not yet implemented. Please provide a real device response or enable ONVIF-based discovery for this brand.",
        };
      } else {
        return { error: "This brand is not yet supported for camera discovery" };
      }
    } catch (error) {
      logger.error("Fetch Cameras From NVR Error:", error);
      return { error: error.message };
    }
  }

  async addSelectedCameras(req, res, _next) {
    try {
      const user_id = req?.verified?.userData?.user_id;
      const { nvrId, cameraIds, cameras: camerasInput } = req.body;
      const cameraList = cameraIds ?? camerasInput;

      if (!nvrId || !Array.isArray(cameraList) || cameraList.length === 0) {
        return res
          .status(400)
          .json(
            Response.userFailResp(
              "Validation Failed",
              "nvrId and cameraIds array are required",
            ),
          );
      }

      if (!mongoose.Types.ObjectId.isValid(nvrId)) {
        return res
          .status(400)
          .json(
            Response.userFailResp(
              "Validation Failed",
              "Invalid nvrId format",
            ),
          );
      }

      const nvr = await NVR.findOne({ _id: nvrId, userId: user_id });
      if (!nvr) {
        return res.status(404).json(Response.notFoundResp("NVR not found"));
      }

      // Get all cameras for this NVR (including inactive ones)
      const allCameras = await Camera.find({ nvrId }).setOptions({ includeInactive: true });

      // Normalize cameraIds to strings for comparison
      const selectedSet = new Set(cameraList.map(id => String(id)));

      // Licence check — cloud only. On-prem cameras are added and removed freely.
      // Licence check. This endpoint syncs the whole isAdded set for ONE NVR, so
      // the question is the tenant-wide total afterwards: cameras added on OTHER
      // NVRs, plus what is being selected here. Neither v1 nor v2 ever checked
      // this, which is how a client on a 1-camera licence ended up with two.
      const admin = await adminModel
        .findOne({ user_id: user_id })
        .select("purchasedCameras")
        .lean();
      const purchased = Number(admin?.purchasedCameras) || 0;
      const nvrCameraIds = allCameras.map((cam) => cam._id);
      const addedElsewhere = await Channel.countDocuments({
        userId: user_id,
        isAdded: true,
        _id: { $nin: nvrCameraIds },
      });
      // Only real channels count — '__none__' is the clear-everything sentinel
      // the UI sends, and matches nothing.
      const selectingHere = allCameras.filter((cam) =>
        selectedSet.has(channelKey(cam))
      ).length;
      const addedHereNow = allCameras.filter((cam) => cam.isAdded).length;
      const currentTotal = addedElsewhere + addedHereNow;
      const wouldBeAdded = addedElsewhere + selectingHere;

      // Refuse only a save that INCREASES the total past the licence. A tenant
      // already over the limit (the old code allowed it, and a licence can be
      // lowered at any time) must still be able to save reductions — otherwise
      // they are stuck: every NVR refuses to save because of cameras on the
      // others, and there is no order in which to fix it.
      if (isLicensingEnforced() && wouldBeAdded > purchased && wouldBeAdded > currentTotal) {
        // Name where the problem actually is. Telling someone to "deselect 32"
        // in a modal where they selected 1 is not actionable — the excess is on
        // their other NVRs.
        let message;
        if (purchased <= 0) {
          message =
            "You do not have any camera license. Please contact support to enable cameras.";
        } else if (addedElsewhere >= purchased) {
          message =
            `Your licence covers ${purchased} camera${purchased === 1 ? "" : "s"}, and ` +
            `${addedElsewhere} ${addedElsewhere === 1 ? "is" : "are"} already added on your ` +
            `other NVRs. Remove ${addedElsewhere - purchased + selectingHere} there before ` +
            `adding here.`;
        } else {
          message =
            `Your licence covers ${purchased} camera${purchased === 1 ? "" : "s"} and ` +
            `${addedElsewhere} ${addedElsewhere === 1 ? "is" : "are"} added on other NVRs, ` +
            `so you can select ${purchased - addedElsewhere} here. ` +
            `Deselect ${selectingHere - (purchased - addedElsewhere)} to continue.`;
        }

        return res.status(403).json(
          Response.accessDeniedResp(message, {
            code: "CAMERA_LICENSE_EXCEEDED",
            limit: purchased,
            inUse: wouldBeAdded,
            addedElsewhere,
            selectingHere,
            selectableHere: Math.max(purchased - addedElsewhere, 0),
          })
        );
      }
      const bulkOps = allCameras.map((cam) => ({
        updateOne: {
          filter: { _id: cam._id },
          update: { $set: { isAdded: selectedSet.has(channelKey(cam)) } },
        },
      }));

      if (bulkOps.length > 0) {
        await Camera.bulkWrite(bulkOps);
      }

      // This endpoint only ever flipped isAdded — a camera discovered before a
      // URL-building fix (or before the streaming server had it) stayed
      // unregistered forever, since nothing else re-registers an existing
      // camera's stream. Re-register every selected camera here; the
      // streaming server treats it as an idempotent upsert on the same uid.
      const newlySelected = isInstallerManaged(nvr) ? [] : allCameras.filter((cam) => selectedSet.has(channelKey(cam)));
      const registrations = Promise.all(
        newlySelected.map(async (cam) => {
          try {
            const uid = `${nvr._id}-${cam._id}`;
            const rtspUrl = buildRTSPUrl(nvr, cam, "main");
            await registerCameraStream(uid, rtspUrl, user_id);
          } catch (streamError) {
            logger.error(`Failed to register stream for camera ${cam._id}:`, streamError);
          }
        }),
      );
      if (nvr.brand !== "securus") await registrations;

      // Fetch all updated cameras (including inactive for complete state)
      const cameras = await Camera.find({ nvrId }).setOptions({ includeInactive: true });

      const addedCount = await Camera.countDocuments({ nvrId, isAdded: true });
      await NVR.findByIdAndUpdate(nvrId, { cameraCount: addedCount });

      // Push the new camera-limit snapshot to this admin's clients — the added
      // count just changed. Without this the over-limit lock keeps showing the
      // stale count and never clears, however many cameras are removed.
      // Fire-and-forget; never blocks the response.
      emitCameraLimit({ userId: user_id });

      return res.status(200).json(
        Response.userSuccessResp("Cameras selection updated successfully", {
          cameras,
          cameraCount: addedCount,
        }),
      );
    } catch (error) {
      logger.error("Add Selected Cameras Error:", error);
      return res
        .status(500)
        .json(Response.errorResp("Failed to update cameras", error.message));
    }
  }

  async editNvrCameras(req, res, _next) {
    try {
      const user_id = req?.verified?.userData?.user_id;
      const { nvrId } = req.params;

      if (!nvrId) {
        return res.status(400).json(Response.userFailResp("Validation Failed", "nvrId is required"));
      }

      if (!mongoose.Types.ObjectId.isValid(nvrId)) {
        return res.status(400).json(Response.userFailResp("Validation Failed", "Invalid nvrId format"));
      }

      const nvr = await NVR.findOne({ _id: nvrId, userId: user_id });
      if (!nvr) {
        return res.status(404).json(Response.notFoundResp("NVR not found"));
      }

      if (isInstallerManaged(nvr) && nvr.connectionMode !== "direct") {
        const cameras = await Camera.find({ nvrId }).setOptions({ includeInactive: true });
        return res.status(200).json(Response.userSuccessResp("Installer cameras retrieved successfully", {
          nvr, availableCameras: cameras.map((cam) => ({
            channelId: cam.localChannelId, name: cam.name, isAdded: cam.isAdded, dbId: cam._id,
          })),
        }));
      }

      if (nvr.connectionMode === "direct") {
        const cameras = await Camera.find({ nvrId }).select("+manualRtspUrl")
          .setOptions({ includeInactive: true });
        return res.status(200).json(
          Response.userSuccessResp("Direct RTSP cameras retrieved successfully", {
            nvr,
            availableCameras: cameras.map(directCameraView),
          }),
        );
      }

      const plainPassword = decrypt(nvr.password);
      const plainIp = decrypt(nvr.ip);

      const camerasData = await this._fetchCamerasFromNvr(nvr.brand, plainIp, nvr.port, nvr.username, plainPassword);
      if (camerasData.error) {
        return res.status(400).json(Response.userFailResp("Failed to fetch cameras", camerasData.error));
      }

      const addedCameras = await Camera.find({ nvrId }).setOptions({ includeInactive: true });
      const addedMap = new Map(
        addedCameras.map((c) => [channelKey(c), { _id: c._id, isAdded: c.isAdded }])
      );
      const dbNameByChannel = new Map(addedCameras.map((c) => [channelKey(c), c.name]));

      // Sync DB name -> NVR's current name when a camera was renamed on the device.
      const renames = camerasData.cameras
        .filter(
          (cam) =>
            dbNameByChannel.has(channelKey(cam)) &&
            cam.name &&
            cam.name !== dbNameByChannel.get(channelKey(cam))
        )
        .map((cam) => ({
          updateOne: {
            // Match on whichever key this deployment actually stores.
            filter: {
              nvrId,
              $or: [{ channelId: channelKey(cam) }, { localChannelId: channelKey(cam) }],
            },
            update: { $set: { name: cam.name } },
          },
        }));
      if (renames.length) {
        await Camera.bulkWrite(renames);
      }

      // Auto-add new cameras found on NVR but not in database. Each one's
      // stream is registered immediately (same as the Add-NVR flow) so it can
      // be previewed right away, regardless of isAdded/selection state.
      const newCameras = camerasData.cameras.filter((cam) => !addedMap.has(channelKey(cam)));
      if (newCameras.length > 0) {
        const cameraDocs = newCameras.map((cam) => ({
          userId: user_id,
          nvrId: nvr._id,
          isAdded: true,
          ...cam,
        }));
        const insertedCameras = await Camera.insertMany(cameraDocs);
        insertedCameras.forEach((savedCam) => {
          addedMap.set(channelKey(savedCam), { _id: savedCam._id, isAdded: savedCam.isAdded });
          try {
            const uid = `${nvr._id}-${savedCam._id}`;
            const rtspUrl = buildRTSPUrl(nvr, savedCam, "main");
            registerCameraStream(uid, rtspUrl, nvr.userId);
          } catch (streamError) {
            logger.error(`Failed to register preview stream for camera ${savedCam._id}:`, streamError);
          }
        });
      }

      // Re-register every already-known camera too — this screen is the only
      // place that re-fetches live channel data for an existing NVR, so it's
      // also the natural place to heal a camera that was registered with a
      // bad URL (e.g. a fixed brand format) or never registered at all.
      // Idempotent upsert on the same uid; fire-and-forget like the block above.
      camerasData.cameras
        .filter((cam) => addedMap.has(channelKey(cam)))
        .forEach((cam) => {
          const { _id: dbId } = addedMap.get(channelKey(cam));
          try {
            const uid = `${nvr._id}-${dbId}`;
            const rtspUrl = buildRTSPUrl(nvr, cam, "main");
            registerCameraStream(uid, rtspUrl, nvr.userId);
          } catch (streamError) {
            logger.error(`Failed to re-register stream for camera ${dbId}:`, streamError);
          }
        });

      const availableCameras = camerasData.cameras.map((cam) => ({
        ...cam,
        isAdded: addedMap.has(channelKey(cam)) ? addedMap.get(channelKey(cam)).isAdded : false,
        dbId: addedMap.has(channelKey(cam)) ? addedMap.get(channelKey(cam))._id : null,
      }));

      if (String(nvr.brand || "").toLowerCase() === "securus") {
        // Discovery can report fewer channels than are saved. Save submits the
        // full selection, so include saved channels to preserve their state.
        const listedChannels = new Set(availableCameras.map(channelKey));
        for (const camera of addedCameras) {
          const channelId = channelKey(camera);
          if (!channelId || listedChannels.has(channelId)) continue;

          availableCameras.push({
            channelId,
            name: camera.name,
            rtspChannels: camera.rtspChannels,
            isAdded: camera.isAdded,
            dbId: camera._id,
          });
          listedChannels.add(channelId);
        }
      }

      return res.status(200).json(
        Response.userSuccessResp("Edit cameras retrieved successfully", { nvr, availableCameras }),
      );
    } catch (error) {
      logger.error("Edit NVR Cameras Error:", error);
      return res.status(500).json(Response.errorResp("Failed to fetch edit data", error.message));
    }
  }

  async removeCamera(req, res, _next) {
    try {
      const user_id = req?.verified?.userData?.user_id;
      const { cameraId } = req.params;

      if (!cameraId) {
        return res.status(400).json(Response.userFailResp("Validation Failed", "cameraId is required"));
      }

      if (!mongoose.Types.ObjectId.isValid(cameraId)) {
        return res.status(400).json(Response.userFailResp("Validation Failed", "Invalid cameraId format"));
      }

      const camera = await Camera.findOne({ _id: cameraId, userId: user_id }).setOptions({ includeInactive: true });
      if (!camera) {
        return res.status(404).json(Response.notFoundResp("Camera not found"));
      }

      const nvrId = camera.nvrId;
      const nvr = await NVR.findOne({ _id: nvrId, userId: user_id });
      if (!nvr) {
        return res.status(404).json(Response.notFoundResp("NVR not found"));
      }
      if (isInstallerManaged(nvr)) {
        return res.status(403).json(Response.accessDeniedResp(
          "This camera is managed through the installer and cannot be deleted from the application.",
          { code: "INSTALLER_MANAGED_CAMERA" },
        ));
      }

      await DeleteService.deleteChannel(cameraId);

      const totalCameras = await Camera.countDocuments({ nvrId }).setOptions({ includeInactive: true });
      await NVR.findByIdAndUpdate(nvrId, { cameraCount: totalCameras });

      // A camera was removed, so the added count dropped — push the snapshot.
      emitCameraLimit({ userId: user_id });

      return res.status(200).json(
        Response.userSuccessResp("Camera removed successfully", { cameraId, nvrId, cameraCount: totalCameras }),
      );
    } catch (error) {
      logger.error("Remove Camera Error:", error);
      return res.status(500).json(Response.errorResp("Failed to remove camera", error.message));
    }
  }

  /**
   * Installer (Qt) removal of one camera: DELETE /nvr/:nvrId/cameras/:localChannelId.
   * Deletes the camera row only (incidents, logs and media stay) and answers
   * with an explicit outcome so the installer drops its local RTSP link only
   * once the cloud side is confirmed: "deleted", or "already_absent" when a
   * retry finds the camera gone on the same owned installer NVR.
   */
  async removeInstallerCamera(req, res, _next) {
    try {
      const user_id = req?.verified?.userData?.user_id;
      const { nvrId } = req.params;
      const localChannelId = String(req.params.localChannelId || "").trim();

      if (!mongoose.Types.ObjectId.isValid(nvrId) || !localChannelId) {
        return res.status(400).json(Response.userFailResp("Validation Failed", "A valid nvrId and localChannelId are required"));
      }

      const nvr = await NVR.findOne({ _id: nvrId, userId: user_id });
      if (!nvr) {
        return res.status(404).json(Response.notFoundResp("NVR not found"));
      }
      if (!isInstallerManaged(nvr)) {
        return res.status(403).json(Response.accessDeniedResp(
          "This NVR is not managed through the installer. Remove its cameras from the application.",
          { code: "NOT_INSTALLER_MANAGED" },
        ));
      }

      const cameras = await Camera.find({ nvrId: nvr._id, localChannelId }).setOptions({ includeInactive: true });
      let outcome = "already_absent";
      for (const camera of cameras) {
        try {
          await DeleteService.deleteChannel(camera._id);
          outcome = "deleted";
        } catch (error) {
          // A concurrent retry may have deleted it first; only a camera that is still there is a failure.
          if (await Camera.exists({ _id: camera._id }).setOptions({ includeInactive: true })) throw error;
        }
      }
      if (cameras.length) {
        const ids = cameras.map((camera) => camera._id);
        await authorizedChannelsModel.updateMany({ channels: { $in: ids } }, { $pull: { channels: { $in: ids } } });
      }

      const cameraCount = await Camera.countDocuments({ nvrId: nvr._id }).setOptions({ includeInactive: true });
      await NVR.updateOne({ _id: nvr._id }, { cameraCount });
      if (outcome === "deleted") emitCameraLimit({ userId: user_id });

      return res.status(200).json(Response.userSuccessResp(
        outcome === "deleted" ? "Camera deleted successfully" : "Camera already deleted",
        { nvrId: String(nvr._id), localChannelId, outcome, cameraCount },
      ));
    } catch (error) {
      logger.error("Remove Installer Camera Error:", error);
      return res.status(500).json(Response.errorResp("Failed to delete camera", error.message));
    }
  }

  static async _fetchCamerasFromNvr(brand, host, username, password) {
    try {
      const brandLower = brand?.toLowerCase();

      if (!['hikvision', 'cpplus'].includes(brandLower)) {
        return {
          error: 'NVR brand not yet supported'
        };
      }

      let deviceInfo, cameraResponse;

      if (brandLower === 'hikvision') {
        const deviceResponse = await fetch(
          `http://${host}/ISAPI/System/deviceInfo`,
          {
            headers: {
              'Authorization': 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64')
            }
          }
        );

        if (!deviceResponse.ok) {
          return { error: 'Failed to fetch device info from Hikvision NVR' };
        }

        deviceInfo = await deviceResponse.json();

        const camerasResponse = await fetch(
          `http://${host}/ISAPI/ContentMgmt/InputProxy/channels`,
          {
            headers: {
              'Authorization': 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64')
            }
          }
        );

        cameraResponse = await camerasResponse.json();

      } else if (brandLower === 'cpplus') {
        const deviceResponse = await fetch(
          `http://${host}/API/System/SystemInfo`,
          {
            headers: {
              'Authorization': 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64')
            }
          }
        );

        if (!deviceResponse.ok) {
          return { error: 'Failed to fetch device info from CP Plus NVR' };
        }

        deviceInfo = await deviceResponse.json();

        const camerasResponse = await fetch(
          `http://${host}/API/ContentMgmt/InputProxy/Channels`,
          {
            headers: {
              'Authorization': 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64')
            }
          }
        );

        cameraResponse = await camerasResponse.json();
      }

      const cameras = Array.isArray(cameraResponse) ? cameraResponse :
                      cameraResponse?.InputProxyChannelList || [];

      return {
        deviceInfo,
        cameras: cameras.map(cam => ({
          id: cam.id || cam.channelId,
          name: cam.name || cam.channelName,
          enabled: cam.enabled !== false
        }))
      };

    } catch (error) {
      return {
        error: error.message || 'Unknown error fetching cameras from NVR'
      };
    }
  }
}

export { NVRService };
export default new NVRService();
