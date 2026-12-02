import { DETECTION_LOG_PERMISSION_KEYS } from "../../../constants/detectionTypes.js";

export let completeConfig = {
    NVR: { view: false, create: false, edit: false, delete: false },
    channels: { view: false, create: false, edit: false, delete: false },
    LIVE: { view: false, create: false, edit: false, delete: false },
    dashboard: { view: false, create: false, edit: false, delete: false },
    incidents: { view: false, create: false, edit: false, delete: false },
    Users: { view: false, create: false, edit: false, delete: false },
    permission: { view: false, create: false, edit: false, delete: false },
    roles: { view: false, create: false, edit: false, delete: false },
    departments: { view: false, create: false, edit: false, delete: false },
    detectionSettings: { view: false, create: false, edit: false, delete: false },
    profiles: { view: false, create: false, edit: false, delete: false },
    recipients: { view: false, create: false, edit: false, delete: false },
    logs: {
        global: { view: false, create: false, edit: false, delete: false },
        accessLogs: { view: false, create: false, edit: false, delete: false },
        attendanceLogs: { view: false, create: false, edit: false, delete: false },
        taggedUsersLogs: { view: false, create: false, edit: false, delete: false },
        detectedUsersLogs: { view: false, create: false, edit: false, delete: false },
        personCountLogs: { view: false, create: false, edit: false, delete: false },
        deskLogs: { view: false, create: false, edit: false, delete: false },
        ANPRLogs: { view: false, create: false, edit: false, delete: false },
        vehicleCheckInOutLogs: { view: false, create: false, edit: false, delete: false },
        productivityLogs: { view: false, create: false, edit: false, delete: false },
        trackLogs: { view: false, create: false, edit: false, delete: false },
        visibilityLogs: { view: false, create: false, edit: false, delete: false },
        guardLogs: { view: false, create: false, edit: false, delete: false },
        sleepActivityLogs: { view: false, create: false, edit: false, delete: false },
        measurementLogs: { view: false, create: false, edit: false, delete: false },
        conveyorLogs: { view: false, create: false, edit: false, delete: false },
        vehicleObstructionLogs: { view: false, create: false, edit: false, delete: false },
        vehicleCountLogs: { view: false, create: false, edit: false, delete: false },
        crusherLogs: { view: false, create: false, edit: false, delete: false },
        cylinderLogs: { view: false, create: false, edit: false, delete: false },
        lineCrossingLogs: { view: false, create: false, edit: false, delete: false },
        waterSpillLogs: { view: false, create: false, edit: false, delete: false },
        unauthorizedAccessLogs: { view: false, create: false, edit: false, delete: false }
    },
    locations: { view: false, create: false, edit: false, delete: false },
    playbacks: { view: false, create: false, edit: false, delete: false }

};

export let adminConfig = {
    NVR: { view: true, create: true, edit: true, delete: true },
    channels: { view: true, create: true, edit: true, delete: true },
    LIVE: { view: true, create: true, edit: true, delete: true },
    dashboard: { view: true, create: true, edit: true, delete: true },
    incidents: { view: true, create: true, edit: true, delete: true },
    Users: { view: true, create: true, edit: true, delete: true },
    permission: { view: true, create: true, edit: true, delete: true },
    roles: { view: true, create: true, edit: true, delete: true },
    departments: { view: true, create: true, edit: true, delete: true },
    recipients: { view: true, create: true, edit: true, delete: true },
    profiles: { view: true, create: true, edit: true, delete: true },
    detectionSettings: { view: true, create: true, edit: true, delete: true },
    logs: {
        global: { view: true, create: true, edit: true, delete: true },
        accessLogs: { view: true, create: true, edit: true, delete: true },
        attendanceLogs: { view: true, create: true, edit: true, delete: true },
        taggedUsersLogs: { view: true, create: true, edit: true, delete: true },
        detectedUsersLogs: { view: true, create: true, edit: true, delete: true },
        personCountLogs: { view: true, create: true, edit: true, delete: true },
        deskLogs: { view: true, create: true, edit: true, delete: true },
        ANPRLogs: { view: true, create: true, edit: true, delete: true },
        vehicleCheckInOutLogs: { view: true, create: true, edit: true, delete: true },
        productivityLogs: { view: true, create: true, edit: true, delete: true },
        trackLogs: { view: true, create: true, edit: true, delete: true },
        visibilityLogs: { view: true, create: true, edit: true, delete: true },
        guardLogs: { view: true, create: true, edit: true, delete: true },
        sleepActivityLogs: { view: true, create: true, edit: true, delete: true },
        measurementLogs: { view: true, create: true, edit: true, delete: true },
        conveyorLogs: { view: true, create: true, edit: true, delete: true },
        vehicleObstructionLogs: { view: true, create: true, edit: true, delete: true },
        vehicleCountLogs: { view: true, create: true, edit: true, delete: true },
        crusherLogs: { view: true, create: true, edit: true, delete: true },
        cylinderLogs: { view: true, create: true, edit: true, delete: true },
        lineCrossingLogs: { view: true, create: true, edit: true, delete: true },
        waterSpillLogs: { view: true, create: true, edit: true, delete: true },
        unauthorizedAccessLogs: { view: true, create: true, edit: true, delete: true }
    },
    locations: { view: true, create: true, edit: true, delete: true },
    playbacks: { view: true, create: true, edit: true, delete: true },

};

export let readConfig = {
    NVR: { view: true, create: false, edit: false, delete: false },
    channels: { view: true, create: false, edit: false, delete: false },
    LIVE: { view: true, create: false, edit: false, delete: false },
    dashboard: { view: true, create: false, edit: false, delete: false },
    incidents: { view: true, create: false, edit: false, delete: false },
    Users: { view: true, create: false, edit: false, delete: false },
    permission: { view: true, create: false, edit: false, delete: false },
    roles: { view: true, create: false, edit: false, delete: false },
    departments: { view: true, create: false, edit: false, delete: false },
    detectionSettings: { view: true, create: false, edit: false, delete: false },
    profiles: { view: true, create: false, edit: false, delete: false },
    recipients: { view: true, create: false, edit: false, delete: false },
    logs: {
        global: { view: true, create: false, edit: false, delete: false },
        accessLogs: { view: true, create: false, edit: false, delete: false },
        attendanceLogs: { view: true, create: false, edit: false, delete: false },
        taggedUsersLogs: { view: true, create: false, edit: false, delete: false },
        detectedUsersLogs: { view: true, create: false, edit: false, delete: false },
        personCountLogs: { view: true, create: false, edit: false, delete: false },
        deskLogs: { view: true, create: false, edit: false, delete: false },
        ANPRLogs: { view: true, create: false, edit: false, delete: false },
        vehicleCheckInOutLogs: { view: true, create: false, edit: false, delete: false },
        productivityLogs: { view: true, create: false, edit: false, delete: false },
        trackLogs: { view: true, create: false, edit: false, delete: false },
        visibilityLogs: { view: true, create: false, edit: false, delete: false },
        guardLogs: { view: true, create: false, edit: false, delete: false },
        sleepActivityLogs: { view: true, create: false, edit: false, delete: false },
        measurementLogs: { view: true, create: false, edit: false, delete: false },
        conveyorLogs: { view: true, create: false, edit: false, delete: false },
        vehicleObstructionLogs: { view: true, create: false, edit: false, delete: false },
        vehicleCountLogs: { view: true, create: false, edit: false, delete: false },
        crusherLogs: { view: true, create: false, edit: false, delete: false },
        cylinderLogs: { view: true, create: false, edit: false, delete: false },
        lineCrossingLogs: { view: true, create: false, edit: false, delete: false },
        waterSpillLogs: { view: true, create: false, edit: false, delete: false },
        unauthorizedAccessLogs: { view: true, create: false, edit: false, delete: false }
    },
    locations: { view: true, create: false, edit: false, delete: false },
    playbacks: { view: true, create: false, edit: false, delete: false }

};

export let writeConfig = {
    NVR: { view: true, create: true, edit: true, delete: false },
    channels: { view: true, create: true, edit: true, delete: false },
    LIVE: { view: true, create: true, edit: true, delete: false },
    dashboard: { view: true, create: true, edit: true, delete: false },
    incidents: { view: true, create: true, edit: true, delete: false },
    Users: { view: true, create: true, edit: true, delete: false },
    permission: { view: true, create: true, edit: true, delete: false },
    roles: { view: true, create: true, edit: true, delete: false },
    departments: { view: true, create: true, edit: true, delete: false },
    detectionSettings: { view: true, create: true, edit: true, delete: false },
    profiles: { view: true, create: true, edit: true, delete: false },
    recipients: { view: true, create: true, edit: true, delete: false },
    logs: {
        global: { view: true, create: true, edit: true, delete: false },
        accessLogs: { view: true, create: true, edit: true, delete: false },
        attendanceLogs: { view: true, create: true, edit: true, delete: false },
        taggedUsersLogs: { view: true, create: true, edit: true, delete: false },
        detectedUsersLogs: { view: true, create: true, edit: true, delete: false },
        personCountLogs: { view: true, create: true, edit: true, delete: false },
        deskLogs: { view: true, create: true, edit: true, delete: false },
        ANPRLogs: { view: true, create: true, edit: true, delete: false },
        vehicleCheckInOutLogs: { view: true, create: true, edit: true, delete: false },
        productivityLogs: { view: true, create: true, edit: true, delete: false },
        trackLogs: { view: true, create: true, edit: true, delete: false },
        visibilityLogs: { view: true, create: true, edit: true, delete: false },
        guardLogs: { view: true, create: true, edit: true, delete: false },
        sleepActivityLogs: { view: true, create: true, edit: true, delete: false },
        measurementLogs: { view: true, create: true, edit: true, delete: false },
        conveyorLogs: { view: true, create: true, edit: true, delete: false },
        vehicleObstructionLogs: { view: true, create: true, edit: true, delete: false },
        vehicleCountLogs: { view: true, create: true, edit: true, delete: false },
        crusherLogs: { view: true, create: true, edit: true, delete: false },
        cylinderLogs: { view: true, create: true, edit: true, delete: false },
        lineCrossingLogs: { view: true, create: true, edit: true, delete: false },
        waterSpillLogs: { view: true, create: true, edit: true, delete: false },
        unauthorizedAccessLogs: { view: true, create: true, edit: true, delete: false }
    },
    locations: { view: true, create: true, edit: true, delete: false },
    playbacks: { view: true, create: true, edit: true, delete: false }
};

const addDetectionLogPermissions = (config, permission) => {
    // movementLogs (Movement History) is not detection-backed but follows the same role defaults.
    for (const key of [...DETECTION_LOG_PERMISSION_KEYS, "movementLogs"]) {
        if (!config.logs[key]) config.logs[key] = { ...permission };
    }
};

addDetectionLogPermissions(completeConfig, { view: false, create: false, edit: false, delete: false });
addDetectionLogPermissions(adminConfig, { view: true, create: true, edit: true, delete: true });
addDetectionLogPermissions(readConfig, { view: true, create: false, edit: false, delete: false });
addDetectionLogPermissions(writeConfig, { view: true, create: true, edit: true, delete: false });

export const LOG_PERMISSION_KEYS = Object.freeze(
    Object.keys(completeConfig.logs).filter((key) => key !== "productivityLogs"),
);

