import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import dotenv from "dotenv";
import mongoose from "mongoose";

import { decryptConfig } from "./decrypt.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, "..");

dotenv.config({ path: path.join(serverRoot, ".env") });

const DEFAULT_LIMIT_PER_TYPE = 20;
// Prod demo account (videoraiqdemo), camera "Main Entrance". The account and NVR come from this camera.
const DEFAULT_TARGET_CHANNEL_ID = "6a7af33c5a456c5d55053b41";
const SAMPLE_FOLDER = "videoraiq_demo_samples";

function parseArgs(argv) {
  const options = {
    execute: false,
    limit: DEFAULT_LIMIT_PER_TYPE,
    targetChannelId: DEFAULT_TARGET_CHANNEL_ID,
    incidentTypes: [],
    sourceFile: null,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];

    if (arg === "--execute") {
      options.execute = true;
    } else if (arg === "--limit") {
      options.limit = Number(next);
      index += 1;
    } else if (arg === "--targetChannelId") {
      options.targetChannelId = next;
      index += 1;
    } else if (arg === "--sourceFile") {
      options.sourceFile = next;
      index += 1;
    } else if (arg === "--types") {
      options.incidentTypes = next
        .split(",")
        .map((type) => type.trim())
        .filter(Boolean);
      index += 1;
    } else if (arg === "--help") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function printHelp() {
  console.log(`
Add sample incidents for every detection type the target account does not have yet.

For each missing incidentType, the newest incidents from other accounts are copied
into the target camera. Each copy gets its own photo file (${SAMPLE_FOLDER} folder)
and is marked undeletable, so the delete APIs and data retention keep it.
Types the account already has are skipped, so re-running only adds new types.

By default this is a dry run. Add --execute to insert.

Usage:
  NODE_ENV=production node scripts/clone-incidents-by-type.js [options]

Options:
  --execute                    Copy photos and insert. Without this, only prints a summary.
  --limit <number>             Max incidents per incidentType. Default: ${DEFAULT_LIMIT_PER_TYPE}
  --types <a,b,c>              Only these incidentType values. Default: all missing types.
  --targetChannelId <objectId> Camera to add them to. Default: ${DEFAULT_TARGET_CHANNEL_ID} (prod demo account)
  --sourceFile <file.json>     Take source incidents from an export of another deployment that uses
                               the same media storage (e.g. globussoft on-prem) instead of this database.
                               EJSON array, canonical format (see ../docs/demo-sample-incidents.md).
  --help                       Show this help.
`);
}

function loadEncryptedConfigIfPresent() {
  if (process.env.NODE_CONFIG) return;

  const nodeEnv = process.env.NODE_ENV || "development";
  const encryptedConfigPath = path.join(serverRoot, "config", `${nodeEnv}.json.enc`);

  if (!process.env.MK) return;

  try {
    const decryptedConfig = decryptConfig(process.env.MK, encryptedConfigPath);
    process.env.NODE_CONFIG = JSON.stringify(decryptedConfig);
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw new Error(`Failed to decrypt ${encryptedConfigPath}: ${error.message}`);
    }
  }
}

function validateOptions(options) {
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 20) {
    throw new Error("--limit must be an integer from 1 to 20");
  }

  if (!mongoose.Types.ObjectId.isValid(options.targetChannelId)) {
    throw new Error("--targetChannelId must be a valid MongoDB ObjectId");
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.help) {
    printHelp();
    return;
  }

  validateOptions(options);
  loadEncryptedConfigIfPresent();

  // Loaded after the config is in place: these read it on import.
  const config = (await import("config")).default;
  const { putMedia } = await import("../utils/mediaStorage.js");
  const { default: uploads, publicMediaPath } = await import("../core/v2/Uploads/uploads.service.js");

  await mongoose.connect(config.get("mongodb_uri"));
  const db = mongoose.connection.db;
  const incidentsCollection = db.collection("incidents");

  const channel = await db.collection("channels").findOne(
    { _id: new mongoose.Types.ObjectId(options.targetChannelId) },
    { projection: { userId: 1, nvrId: 1, name: 1, customName: 1 } },
  );
  if (!channel?.userId || !channel.nvrId) {
    throw new Error(`Camera ${options.targetChannelId} not found in this database (NODE_ENV=${process.env.NODE_ENV || "development"})`);
  }
  const targetUserId = String(channel.userId);
  const owner = await db.collection("admins").findOne(
    { user_id: { $in: [targetUserId, Number(targetUserId)] } },
    { projection: { email: 1 } },
  );
  console.log(`Target: ${owner?.email || "unknown account"} (userId ${targetUserId}), camera "${channel.customName || channel.name}"`);

  const existingTypes = new Set(await incidentsCollection.distinct("incidentType", { userId: targetUserId }));
  const wanted = (type) => Boolean(type) && !existingTypes.has(type)
    && (!options.incidentTypes.length || options.incidentTypes.includes(type));

  const byType = new Map();
  if (options.sourceFile) {
    // Another deployment's export (its database isn't reachable from here). Its photos must be on the same storage.
    const exported = mongoose.mongo.BSON.EJSON.parse(
      fs.readFileSync(options.sourceFile, "utf8").replace(/^﻿/, ""),
      { relaxed: false },
    );
    if (!Array.isArray(exported)) throw new Error(`${options.sourceFile} must hold a JSON array of incidents`);
    const newestFirst = (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    for (const incident of exported.filter((doc) => wanted(doc?.incidentType)).sort(newestFirst)) {
      const list = byType.get(incident.incidentType) || [];
      if (list.length < options.limit) byType.set(incident.incidentType, [...list, incident]);
    }
  } else {
    const sourceMatch = { userId: { $ne: targetUserId }, incidentType: { $exists: true, $ne: null } };
    for (const incidentType of (await incidentsCollection.distinct("incidentType", sourceMatch)).filter(wanted)) {
      byType.set(incidentType, await incidentsCollection
        .find({ ...sourceMatch, incidentType })
        .sort({ createdAt: -1, _id: -1 })
        .limit(options.limit)
        .toArray());
    }
  }

  const summary = [...byType.keys()].sort().map((incidentType) => ({ incidentType, selected: byType.get(incidentType).length }));
  const sources = [...byType.values()].flat();

  console.log(`Source: ${options.sourceFile ? `file ${options.sourceFile}` : "this database (other accounts)"}`);
  console.log(`Types the account already has (skipped): ${existingTypes.size}`);
  if (summary.length) console.table(summary);
  console.log(`New types: ${summary.length}, incidents to add: ${sources.length}`);

  if (!options.execute) {
    console.log("Dry run only. Re-run with --execute to copy photos and insert.");
    return;
  }
  if (sources.length === 0) {
    console.log("Nothing to add: the account already has every detection type.");
    return;
  }

  // Each copy gets its own photo, so deleting the source incident (or its retention) never breaks it.
  const clones = [];
  const skipped = [];
  for (let index = 0; index < sources.length; index += 4) {
    await Promise.all(sources.slice(index, index + 4).map(async (source) => {
      const clone = {
        ...source,
        _id: new mongoose.Types.ObjectId(),
        userId: targetUserId,
        nvrId: channel.nvrId,
        channelId: channel._id,
        undeletable: true,
      };
      if (source.Image) {
        try {
          const buffer = await uploads.readMediaBuffer(source.Image);
          clone.Image = publicMediaPath(await putMedia({
            buffer,
            mediaType: "image",
            folderName: SAMPLE_FOLDER,
            originalName: path.basename(source.Image),
            objectId: String(clone._id),
          }));
          clone.sampleSourceImage = source.Image;
        } catch (error) {
          skipped.push({ incidentType: source.incidentType, source: String(source._id), reason: `photo copy failed: ${error.message}` });
          return;
        }
      }
      clones.push(clone);
    }));
  }

  if (skipped.length) {
    console.log(`Skipped ${skipped.length} incidents whose photo could not be copied:`);
    console.table(skipped);
  }
  if (clones.length === 0) return;
  const result = await incidentsCollection.insertMany(clones, { ordered: true });
  console.log(`Inserted undeletable sample incidents: ${result.insertedCount}`);
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
