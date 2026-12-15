import Joi from "joi";

const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

/**
 * Percent-encode the user:password part of a pasted RTSP link, so passwords with
 * characters like @ : / # ? { } ) still form a valid URL. Already-encoded links stay
 * the same (decode, then encode). The last "@" ends the credentials, so "@" may be in
 * the password. ffmpeg decodes the credentials before logging in.
 * ponytail: a raw password containing "%" + two hex digits is read as already encoded;
 * add an explicit "raw password" field to the form if that ever happens.
 */
export function encodeRtspCredentials(url) {
  const m = String(url).trim().match(/^(rtsps?:\/\/)(.*)@([^@]*)$/i);
  if (!m) return String(url).trim();
  const [, scheme, userinfo, host] = m;
  const at = userinfo.indexOf(":");
  const enc = (s) => encodeURIComponent(safeDecode(s));
  const creds = at < 0 ? enc(userinfo) : `${enc(userinfo.slice(0, at))}:${enc(userinfo.slice(at + 1))}`;
  return `${scheme}${creds}@${host}`;
}

const rtspUriSchema = Joi.string().uri({ scheme: ["rtsp", "rtsps"] });

class NVRValidation {
  createNvr(body) {
    const schema = Joi.object().keys({
      userId: Joi.string().required(),

      nvrName: Joi.string().required().trim().messages({
        "any.required": "nvrName is required.",
      }),

      ipAddress: Joi.string()
        .ip({ version: ["ipv4", "ipv6"] })
        .required()
        .messages({
          "string.ip": "ipAddress must be a valid IPv4 or IPv6 address.",
          "any.required": "ipAddress is required.",
        }),

      port: Joi.number().integer().min(1).max(65535).required().messages({
        "number.base": "port must be a number.",
        "number.min": "port must be between 1 and 65535.",
        "number.max": "port must be between 1 and 65535.",
        "any.required": "port is required.",
      }),

      username: Joi.string().allow("", null), // optional
      password: Joi.string().allow("", null), // optional

      model: Joi.string().allow("", null), // optional
      location: Joi.string().allow("", null), // optional

      isOnline: Joi.boolean().default(false), // optional (server-side maintained)
      lastChecked: Joi.date().allow(null), // optional (server-side maintained)
    });

    const result = schema.validate(body); //Return all validation errors in the response
    return result;
  }
  getNvr(body) {
    const schema = Joi.object().keys({
      nvrId: Joi.string().required().messages({
        "any.required": "nvrId is required.",
      }),
    });

    const result = schema.validate(body);
    return result;
  }
  registerNVR(data) {
    return Joi.object({
      ip: Joi.alternatives()
        .try(
          Joi.string().ip({ version: ["ipv4"], cidr: "forbidden" }),
          Joi.string().hostname()
        )
        .required(),
      port: Joi.number().port().required(),
      rtspPort: Joi.number().port().required(),
      nvrName: Joi.string()
        .min(1)
        .pattern(/^[^<>"'`\\(){}[\]]+$/) // Disallow script-related characters
        .required()
        .messages({
          "string.pattern.base":
            "nvrName must not contain script-related characters.",
        }),
      username: Joi.string().min(1).required(),
      password: Joi.string().min(1).required(),
      brand: Joi.string().required(),
      location: Joi.string().required().trim().messages({
        "any.required": "Location is required.",
      }),
      streamEndpoint: Joi.when("brand", {
        is: "camera",
        then: Joi.string().min(1).required(),
        otherwise: Joi.optional(),
      }),
    }).validate(data);
  }

  directNVR(data) {
    // Store the link with its credentials encoded, so any camera password is accepted.
    const rtspUrl = Joi.string().custom((value, helpers) => {
      const encoded = encodeRtspCredentials(value);
      return rtspUriSchema.validate(encoded).error
        ? helpers.error("string.uriCustomScheme", { scheme: "rtsp|rtsps" })
        : encoded;
    });
    return Joi.object({
      nvrName: Joi.string().min(1).max(50).required(),
      location: Joi.string().trim().min(1).max(150).required(),
      brand: Joi.string()
        .valid("hikvision", "cpplus", "dahua", "prama", "tiandy", "securus", "hanwha", "honeywell", "uniview")
        .required(),
      cameras: Joi.array().items(Joi.object({
        _id: Joi.string().hex().length(24).optional(),
        name: Joi.string().trim().min(1).max(100).required(),
        rtspUrl: Joi.when("_id", {
          is: Joi.exist(),
          then: rtspUrl.allow("").optional(),
          otherwise: rtspUrl.required(),
        }),
      })).min(1).max(128).required(),
    }).validate(data, { abortEarly: false });
  }

  updateNVR(data) {
    return Joi.object({
      ip: Joi.string().required(),
      port: Joi.number().port().required(),
      rtspPort: Joi.number().port().required(),
      nvrName: Joi.string()
        .min(1)
        .pattern(/^[^<>"'`\\(){}[\]]+$/) // Disallow script-related characters
        .required()
        .messages({
          "string.pattern.base":
            "nvrName must not contain script-related characters.",
        }),
      username: Joi.string().min(1).required(),
      oldPassword: Joi.string().allow("").optional(),
      newPassword: Joi.string().allow("").optional(),
      brand: Joi.string().allow("").required(),
      location: Joi.string().required().trim().messages({
        "any.required": "Location is required.",
      }),
    }).validate(data);
  }
  getChannel(body) {
    const schema = Joi.object().keys({
      channelId: Joi.string().required(),
    });

    const result = schema.validate(body);
    return result;
  }
  nvrSchema() {
    return Joi.object({
      nvrName: Joi.string().required().messages({
        "string.base": "nvrName must be a string",
        "any.required": "nvrName is required",
      }),
      brand: Joi.string()
        .valid("hikvision", "cpplus", "dahua", "prama", "tiandy", "securus", "hanwha", "honeywell", "uniview")
        .required()
        .messages({
          "any.only": "brand must be one of hikvision, cpplus, dahua, prama, tiandy, securus, hanwha, honeywell, uniview",
          "any.required": "brand is required",
        }),
      deviceName: Joi.string().allow("").optional(),
      location: Joi.string().allow("").optional(),
      domain: Joi.string().uri({ scheme: ["http", "https"] }).required().messages({
        "string.uri": "domain must be a valid URI",
        "any.required": "domain is required",
      }),
      localNvrId: Joi.string().required().messages({
        "string.base": "localNvrId must be a string",
        "any.required": "localNvrId is required",
      }),
    });
  }
  cameraSchema() {
    return Joi.object({
      name: Joi.string().required().messages({
        "string.base": "name must be a string",
        "any.required": "name is required",
      }),
      streamingPath: Joi.string().required().messages({
        "string.uri": "streamingPath must be a string",
        "any.required": "streamingPath is required",
      }),
      localChannelId: Joi.string().required().messages({
        "string.base": "localChannelId must be a string",
        "any.required": "localChannelId is required",
      }),
    });
  }
  registerNvrMetadataSchema(body) {
    return Joi.object({
      nvr: this.nvrSchema().required().messages({
        "any.required": "NVR metadata is required",
      }),
      cameras: Joi.array()
        .items(this.cameraSchema())
        .min(1)
        .required()
        .messages({
          "array.min": "At least one camera must be provided",
          "any.required": "Cameras list is required",
        }),
    }).validate(body);
  }
  updateNvrLocalSchema(body) {
    return Joi.object({
      nvrName: Joi.string().optional(),
      brand: Joi.string()
        .valid("hikvision", "cpplus", "dahua", "prama", "tiandy", "securus", "hanwha", "honeywell", "uniview")
        .optional(),
      deviceName: Joi.string().allow("").optional(),
      location: Joi.string().allow("").optional(),
      domain: Joi.string().uri({ scheme: ["http", "https"] }).optional(),
      cameras: Joi.array().items(this.cameraSchema()).optional(),
    }).validate(body);
  }
}

export default new NVRValidation();
