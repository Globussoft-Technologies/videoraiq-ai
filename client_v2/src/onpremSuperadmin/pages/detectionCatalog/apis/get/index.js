import { backendApiRoot } from '../../../../utils/apiRoot.js';
import axios from '../../../../utils/http.js'
import { waitForToken } from '../../../../utils/waitForToken'

const apiUrl = backendApiRoot

// AI detection types available on the platform, with per-detection client counts.
export const getDetectionCatalog = async () => {
  const token = await waitForToken()
  const response = await axios.get(`${apiUrl}/onprem-superadmin/detection-catalog/`, {
    headers: {
      'Content-Type': 'application/json',
      'x-access-token': token,
    },
  })

  return response.data
}
