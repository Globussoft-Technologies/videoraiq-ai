import { backendApiRoot } from '../../../../utils/apiRoot.js';
import axios from '../../../../utils/http.js'
import { waitForToken } from '../../../../utils/waitForToken'

const apiUrl = backendApiRoot

const authHeaders = (token) => ({
  headers: {
    'Content-Type': 'application/json',
    'x-access-token': token,
  },
})

// Set the client's total purchased cameras.
export const updatePurchasedCameras = async (adminId, purchasedCameras) => {
  const token = await waitForToken()
  const response = await axios.put(
    `${apiUrl}/onprem-superadmin/client-config/${adminId}/purchased-cameras`,
    { purchasedCameras },
    authHeaders(token)
  )
  return response.data
}

// Set a single detection's camera allocation and/or enabled flag.
export const updateDetection = async (adminId, settingType, { cameraAllocation, enabled }) => {
  const token = await waitForToken()
  const response = await axios.put(
    `${apiUrl}/onprem-superadmin/client-config/${adminId}/detections/${settingType}`,
    { cameraAllocation, enabled },
    authHeaders(token)
  )
  return response.data
}

export const updateDetectionDisplayName = async (adminId, settingType, displayName) => {
  const token = await waitForToken()
  const response = await axios.put(
    `${apiUrl}/onprem-superadmin/client-config/${encodeURIComponent(adminId)}/detections/${encodeURIComponent(settingType)}/display-name`,
    { displayName },
    authHeaders(token)
  )
  return response.data
}

// Toggle one detection's enabled flag for a single camera (ClientCameraDetection).
export const updateCameraDetection = async (adminId, cameraId, { settingType, enabled }) => {
  const token = await waitForToken()
  const response = await axios.patch(
    `${apiUrl}/onprem-superadmin/client/${adminId}/cameras/${cameraId}/detections`,
    { settingType, enabled },
    authHeaders(token)
  )
  return response.data
}

export const updateModuleConfig = async (adminId, moduleKey, permissions) => {
  const token = await waitForToken()
  const response = await axios.put(
    `${apiUrl}/onprem-superadmin/client-config/${adminId}/modules/${moduleKey}`,
    { permissions },
    authHeaders(token)
  )
  return response.data
}

/**
 * Refresh the platform detection list. Re-reads the shared catalog the client
 * backend publishes from its DETECTION_TYPES constants, so a detection added
 * there appears here without redeploying the superadmin service.
 */
export const syncDetectionCatalog = async () => {
  const token = await waitForToken()
  const response = await axios.post(
    `${apiUrl}/onprem-superadmin/detection-catalog/sync`,
    {},
    authHeaders(token)
  )
  return response.data
}
