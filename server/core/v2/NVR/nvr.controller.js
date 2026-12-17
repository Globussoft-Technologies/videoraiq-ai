import NVRService from "./nvr.service.js";

class NVRController {
  async registerNvr(req, res, next) {
    /* #swagger.tags = ['NVR']
       #swagger.description = 'Register a new NVR and store its associated camera details'
       #swagger.parameters['data'] = {
           in: 'body',
           description: 'NVR registration details',
           required: true,
           schema: { $ref: "#/definitions/registerNVR" }
       }
       #swagger.responses[201] = {
           description: 'NVR and cameras registered successfully'
       }
       #swagger.responses[400] = {
           description: 'Validation error or missing required fields'
       }
       #swagger.responses[500] = {
           description: 'Internal server error'
       }
        #swagger.security = [{
         "EncryptedAuthToken": []
      }]
    */
    return NVRService.registerNvr(req, res, next);
  }

  async allNvrs(req, res, next) {
    /* #swagger.tags = ['NVR']
         #swagger.description = 'Retrieve all NVRs'
         #swagger.responses[200] = {
             description: 'List of NVRs returned successfully'
         }
         #swagger.responses[500] = {
             description: 'Internal server error'
         }
        #swagger.security = [{
         "EncryptedAuthToken": []
        }]
        */
    return NVRService.allNvrs(req, res, next);
  }

  async updateNvr(req, res, next) {
    /* #swagger.tags = ['NVR']
       #swagger.description = 'Update details of an existing NVR'
       #swagger.parameters['data'] = {
           in: 'body',
           description: 'Updated NVR details',
           required: true,
           schema: { $ref: "#/definitions/updateNVR" }
       }
       #swagger.responses[200] = {
           description: 'NVR updated successfully'
       }
       #swagger.responses[400] = {
           description: 'Validation error or missing required fields'
       }
       #swagger.responses[404] = {
           description: 'NVR not found'
       }
       #swagger.responses[500] = {
           description: 'Internal server error'
       }
        #swagger.security = [{
         "EncryptedAuthToken": []
      }]
    */
    return NVRService.updateNvr(req, res, next);
  }

  async updateNvrChannels(req, res, next) {
    /* #swagger.tags = ['NVR']
       #swagger.description = 'Refetch and update channels for a specific NVR'
       #swagger.responses[200] = {
           description: 'NVR channels updated successfully'
       }
       #swagger.responses[404] = {
           description: 'NVR not found'
       }
       #swagger.responses[500] = {
           description: 'Internal server error'
       }
        #swagger.security = [{
         "EncryptedAuthToken": []
      }]
    */
    return NVRService.updateNvrChannels(req, res, next);
  }

  async deleteNvr(req, res, next) {
    /* #swagger.tags = ['NVR']
       #swagger.description = 'Delete an NVR and its associated cameras'
       
       #swagger.responses[200] = {
           description: 'NVR and associated cameras deleted successfully'
       }
       #swagger.responses[404] = {
           description: 'NVR not found'
       }
       #swagger.responses[500] = {
           description: 'Internal server error'
       }
        #swagger.security = [{
         "EncryptedAuthToken": []
      }]
    */
    return NVRService.deleteNvr(req, res, next);
  }

  async getNvrById(req, res, next) {
    /* #swagger.tags = ['NVR']
       #swagger.description = 'Retrieve an NVR by its ID'
       #swagger.responses[200] = {
           description: 'NVR retrieved successfully'
       }
       #swagger.responses[404] = {
           description: 'NVR not found'
       }
       #swagger.responses[500] = {
           description: 'Internal server error'
       }
        #swagger.security = [{
         "EncryptedAuthToken": []
      }]
    */
    return NVRService.getNvrById(req, res, next);
  }

  async getAllNvrs(req, res, next) {
    /* #swagger.tags = ['NVR']
         #swagger.description = 'Retrieve all NVRs'
         #swagger.parameters['skip'] = {
            in: 'query',
            description: 'Number of NVRs to skip',
            required: false,
            type: 'integer',
            example: 0
          }
        #swagger.parameters['limit'] = {
            in: 'query',
            description: 'Number of NVRs to return',
            required: false,
            type: 'integer',
            example: 10
        }
         #swagger.responses[200] = {
             description: 'List of NVRs returned successfully'
         }
         #swagger.responses[500] = {
             description: 'Internal server error'
         }
        #swagger.security = [{
         "EncryptedAuthToken": []
        }]
        */
    return NVRService.getAllNvrs(req, res, next);
  }
  async getNVRsWithChannels(req, res, next) {
    /* #swagger.tags = ['NVR']
         #swagger.description = 'Retrieve all NVRs with their associated channels'
         #swagger.parameters['settingType'] = {
            in: 'query',
            description: 'Type of detection setting (e.g., countPersonsSettings, motionDetectionSettings, genericObjectDetectionSettings)',
            required: false,
            type: 'string',
            enum: ['countPersonsSettings', 'motionDetectionSettings', 'genericObjectDetectionSettings', 'countVehiclesSettings', 'loiteringWithoutAuthSettings', 'loiteringWithAuthSettings', 'unauthorizedAccessSettings', 'lineCrossingSettings', 'fireSmokeDetectionSettings', 'personFallSickDetectionSettings', 'weaponDetectionSettings', 'unattendedBaggageDetectionSettings'],
            example: 'motionDetectionSettings'
            }
         #swagger.responses[200] = {
             description: 'List of NVRs with channels returned successfully'
         }
         #swagger.responses[500] = {
             description: 'Internal server error'
         }
            #swagger.security = [{
             "EncryptedAuthToken": []
        }]
        */
    return NVRService.getNVRsWithChannels(req, res, next);
  }
  async getNVRLocations(req, res, next) {
    /* #swagger.tags = ['NVR']
         #swagger.description = 'Retrieve locations of all NVRs'
         #swagger.responses[200] = {
             description: 'List of NVR locations returned successfully'
         }
         #swagger.responses[500] = {
             description: 'Internal server error'
         }
            #swagger.security = [{
             "EncryptedAuthToken": []
        }]
        */
    return NVRService.getNVRLocations(req, res, next);
  }
  async addNvr(req, res, next) {
    /* #swagger.tags = ['NVR']
       #swagger.description = 'Add a new NVR to the system'
       #swagger.parameters['data'] = {
           in: 'body',
           description: 'NVR details to add',
           required: true,
           schema: { $ref: "#/definitions/addNVR" }
       }
       #swagger.responses[201] = {
           description: 'NVR added successfully'
       }
       #swagger.responses[400] = {
           description: 'Validation error or missing required fields'
       }
       #swagger.responses[500] = {
           description: 'Internal server error'
       }
        #swagger.security = [{
         "EncryptedAuthToken": []
      }]
    */
    return NVRService.addNvr(req, res, next);
  }
  async deleteAllNvrs(req, res, next) {
    /* #swagger.tags = ['NVR']
       #swagger.description = 'Delete all NVRs and their associated cameras of an user'

       #swagger.responses[200] = {
           description: 'All NVRs and associated cameras deleted successfully'
       }
       #swagger.responses[500] = {
           description: 'Internal server error'
       }
        #swagger.security = [{
         "EncryptedAuthToken": []
      }]
    */
    return NVRService.deleteAllNvrs(req, res, next);
  }

  async registerAndFetchCameras(req, res, next) {
    /* #swagger.tags = ['NVR']
       #swagger.description = 'Register NVR (if new) or fetch existing, and return available cameras for user selection'
       #swagger.parameters['data'] = {
           in: 'body',
           description: 'NVR credentials',
           required: true,
           schema: { $ref: "#/definitions/registerNVR" }
       }
       #swagger.responses[200] = {
           description: 'Cameras fetched from existing NVR'
       }
       #swagger.responses[201] = {
           description: 'NVR registered and cameras fetched successfully'
       }
       #swagger.responses[400] = {
           description: 'Validation error or authentication failed'
       }
       #swagger.responses[500] = {
           description: 'Internal server error'
       }
        #swagger.security = [{
         "EncryptedAuthToken": []
      }]
    */
    return NVRService.registerAndFetchCameras(req, res, next);
  }

  async createDirectNvr(req, res, next) {
    return NVRService.createDirectNvr(req, res, next);
  }

  async updateDirectNvr(req, res, next) {
    return NVRService.updateDirectNvr(req, res, next);
  }

  async addSelectedCameras(req, res, next) {
    /* #swagger.tags = ['NVR']
       #swagger.description = 'Update camera selection - mark cameras in cameraIds as added (isAdded=true), others as not added (isAdded=false)'
       #swagger.parameters['data'] = {
           in: 'body',
           description: 'NVR ID and selected camera channel IDs',
           required: true,
           schema: {
               type: 'object',
               properties: {
                   nvrId: { type: 'string', description: 'MongoDB ID of the NVR' },
                   cameraIds: { type: 'array', items: { type: 'string' }, description: 'Array of channel IDs to select as added. Cameras not in this list will be marked as not added' }
               },
               required: ['nvrId', 'cameraIds']
           }
       }
       #swagger.responses[200] = {
           description: 'Camera selection updated successfully'
       }
       #swagger.responses[400] = {
           description: 'Validation error or missing required fields'
       }
       #swagger.responses[404] = {
           description: 'NVR not found'
       }
       #swagger.responses[500] = {
           description: 'Internal server error'
       }
        #swagger.security = [{
         "EncryptedAuthToken": []
      }]
    */
    return NVRService.addSelectedCameras(req, res, next);
  }

  async editNvrCameras(req, res, next) {
    /* #swagger.tags = ['NVR']
       #swagger.description = 'Get NVR cameras for editing — returns all device cameras with isAdded flag'
       #swagger.responses[200] = { description: 'Edit data retrieved successfully' }
       #swagger.responses[404] = { description: 'NVR not found' }
       #swagger.responses[500] = { description: 'Internal server error' }
       #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return NVRService.editNvrCameras(req, res, next);
  }

  async removeCamera(req, res, next) {
    /* #swagger.tags = ['NVR']
       #swagger.description = 'Remove a camera from an NVR'
       #swagger.responses[200] = { description: 'Camera removed successfully' }
       #swagger.responses[404] = { description: 'Camera not found' }
       #swagger.responses[500] = { description: 'Internal server error' }
       #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return NVRService.removeCamera(req, res, next);
  }

  async removeInstallerCamera(req, res, next) {
    /* #swagger.tags = ['NVR']
       #swagger.description = 'Installer: permanently delete one camera of an installer-managed NVR by its localChannelId. Keeps the NVR, its other cameras and historical data. Idempotent: a retry answers outcome "already_absent".'
       #swagger.responses[200] = { description: 'outcome is "deleted" or "already_absent"; data has nvrId, localChannelId, outcome, cameraCount' }
       #swagger.responses[400] = { description: 'Invalid nvrId or localChannelId' }
       #swagger.responses[403] = { description: 'No delete permission, or NVR not installer-managed (NOT_INSTALLER_MANAGED)' }
       #swagger.responses[404] = { description: 'NVR not found for this account' }
       #swagger.responses[500] = { description: 'Internal server error' }
       #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return NVRService.removeInstallerCamera(req, res, next);
  }
}

export default new NVRController();
