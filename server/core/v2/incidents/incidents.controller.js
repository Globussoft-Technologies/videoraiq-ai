import incidentsService from "./incidents.service.js";
class IncidentsController {
  async getCashMovementLogs(req, res, next) {
    return incidentsService.getCashMovementLogs(req, res, next);
  }
  async getPersonSittingOnCanLogs(req, res, next) {
    return incidentsService.getPersonSittingOnCanLogs(req, res, next);
  }
  async getSuspendedLoadLogs(req, res, next) { return incidentsService.getSuspendedLoadLogs(req, res, next); }
  async getEmotionDetectionLogs(req, res, next) {
    return incidentsService.getEmotionDetectionLogs(req, res, next);
  }
  async getTheftDetectionLogs(req, res, next) {
    return incidentsService.getTheftDetectionLogs(req, res, next);
  }

  async getMachineOpsDetectionLogs(req, res, next) {
    return incidentsService.getMachineOpsDetectionLogs(req, res, next);
  }
  async getGenderAgeDetectionLogs(req, res, next) {
    return incidentsService.getGenderAgeDetectionLogs(req, res, next);
  }
  async getPersonPostureDetectionLogs(req, res, next) {
    return incidentsService.getPersonPostureDetectionLogs(req, res, next);
  }
  async getCansStackDetectionLogs(req, res, next) {
    return incidentsService.getCansStackDetectionLogs(req, res, next);
  }

  async createIncidents(req, res, next) {
    /* 
    #swagger.tags = ['Incidents']
    #swagger.description = 'Create a new incident based on the incident type'

    #swagger.parameters['data'] = {
      in: 'body',
      description: 'Incident creation payload based on incident type',
      required: true,
      schema: { $ref: '#/definitions/createIncidents' }
    }
    #swagger.responses[201] = {
      description: 'Incident created successfully'
    }
    #swagger.responses[400] = {
      description: 'Validation error or missing required fields'
    }
    #swagger.responses[500] = {
      description: 'Internal server error'
    }
    */

    return incidentsService.createIncidents(req, res, next);
  }
  async getAllIncidentsById(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get all camera channels by NVR ID (populated)'
    #swagger.parameters['channelId'] = {
                            in: 'query',
                            type:'String',
                            description: 'channelId',
    } 
    #swagger.parameters['incidentId'] = {
                            in: 'query',
                            type:'String',
                            description: 'channelId',
    } 
    #swagger.parameters['skip'] = {
                            in: 'query',
                            type:'integer',
                            description: 'results skip',
    } 
    #swagger.parameters['limit'] = {
                            in: 'query',
                            type:'integer',
                            description:'limit',
    }
    #swagger.parameters['liveDemoData'] = {
                            in: 'query',
                            type:'boolean',
                            description: 'true -> demo incidents only, false/omitted -> real incidents only (default)',
    }
    #swagger.responses[200] = {
        description: 'List of channels for given NVR'
    }
    #swagger.responses[400] = {
        description: 'Invalid NVR ID'
    }
    #swagger.responses[500] = {
        description: 'Internal server error'
    }
    #swagger.security = [{
    "EncryptedAuthToken": []
    }]
    */
    return incidentsService.getAllIncidentsById(req, res, next);
  }

  async getAllIncidents(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get all camera channels related to user'
    #swagger.parameters['skip'] = {
                            in: 'query',
                            type:'integer',
                            description: 'results skip',
    } 
    #swagger.parameters['limit'] = {
                            in: 'query',
                            type:'integer',
                            description:'limit',
    } 
    #swagger.parameters['data'] = {
        in: 'body',
        description: 'Fields to update',
        required: false,
        schema: { $ref: "#/definitions/getIncidentsFilter" }
    }
    #swagger.responses[200] = {
        description: 'List of channels for given NVR'
    }
    #swagger.responses[400] = {
        description: 'Invalid NVR ID'
    }
    #swagger.responses[500] = {
        description: 'Internal server error'
    }
    #swagger.security = [{
    "EncryptedAuthToken": []
    }]
    */
    return incidentsService.getAllIncidents(req, res, next);
  }

  async updateIncident(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Update specific fields of Incident'
    #swagger.parameters['id'] = {
        in: 'path',
        description: 'Incident ID',
        required: true,
        type: 'string'
    }
    #swagger.parameters['data'] = {
        in: 'body',
        description: 'Fields to update',
        required: true,
        schema: { $ref: "#/definitions/updateIncident" }
    }
    #swagger.responses[200] = {
        description: 'Incident updated successfully'
    }
    #swagger.responses[400] = {
        description: 'Invalid input or missing data'
    }
    #swagger.responses[500] = {
        description: 'Internal server error'
    }
    #swagger.security = [{
        "EncryptedAuthToken": []
    }]
    */
    return await incidentsService.updateIncident(req, res, next);
  }

  async editIncidentDetails(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Edit incident details except image'
    #swagger.parameters['id'] = {
        in: 'path',
        description: 'Incident ID',
        required: true,
        type: 'string'
    }
    #swagger.parameters['data'] = {
        in: 'body',
        description: 'Fields to update (Image will be ignored)',
        required: true,
        schema: { $ref: "#/definitions/editIncidentDetails" }
    }
    #swagger.responses[200] = {
        description: 'Incident details updated successfully'
    }
    #swagger.responses[400] = {
        description: 'Invalid input or missing data'
    }
    #swagger.responses[500] = {
        description: 'Internal server error'
    }
    #swagger.security = [{
        "EncryptedAuthToken": []
    }]
    */

    return await incidentsService.editIncidentDetails(req, res, next);
  }

  async deleteIncident(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Delete a Incident'
    #swagger.parameters['id'] = {
        in: 'path',
        description: 'Incident ID',
        required: true,
        type: 'string'
    }
    #swagger.responses[200] = {
        description: 'Incident deleted successfully'
    }
    #swagger.responses[400] = {
        description: 'Invalid Channel ID'
    }
    #swagger.responses[500] = {
        description: 'Internal server error'
    }
    #swagger.security = [{
    "EncryptedAuthToken": []
    }]
    */
    return await incidentsService.deleteIncident(req, res, next);
  }

  async deleteIncidentsByIds(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Delete Incidents by IDs'
    #swagger.parameters['data'] = {
        in: 'body',
        description: 'Fields to update',
        required: true,
        schema: { $ref: "#/definitions/deleteIncidentsByIds" }
    }
    #swagger.responses[200] = {
        description: 'Incidents deleted successfully'
    }
    #swagger.responses[400] = {
        description: 'Invalid Channel ID'
    }
    #swagger.responses[500] = {
        description: 'Internal server error'
    }
    #swagger.security = [{
    "EncryptedAuthToken": []
    }]
    */
    return await incidentsService.deleteIncidentsByIds(req, res, next);
  }

  async getIncidentsDetails(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get a Incident'
    #swagger.parameters['search'] = {
                            in: 'query',
                            type:'string',
                            description:'provide search string',
    } 
    #swagger.parameters['skip'] = {
                            in: 'query',
                            type:'integer',
                            description: 'results skip',
    } 
    #swagger.parameters['limit'] = {
                            in: 'query',
                            type:'integer',
                            description:'limit',
    } 
    #swagger.parameters['channelId'] = {
                            in: 'query',
                            type:'string',
                            description:'Provide channel _id',
    } 
    #swagger.parameters['nvrId'] = {
                            in: 'query',
                            type:'string',
                            description:'Provide nvr _id',
    } 
    #swagger.parameters['data'] = {
        in: 'body',
        description: 'Fields to update',
        required: true,
        schema: { $ref: "#/definitions/getIncidentsDetails" }
    }
    #swagger.responses[200] = {
        description: 'Incident fetched successfully'
    }
    #swagger.responses[400] = {
        description: 'Invalid Channel ID'
    }
    #swagger.responses[500] = {
        description: 'Internal server error'
    }
    #swagger.security = [{
    "EncryptedAuthToken": []
    }]
    */
    return await incidentsService.getIncidentsDetails(req, res, next);
  }
  async updateReportStatus(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Update report status of an Incident'
    #swagger.parameters['data'] = {
        in: 'body',
        description: 'Fields to update',
        required: true,
        schema: { $ref: "#/definitions/updateReportStatus" }
    }
    #swagger.responses[200] = {
        description: 'Incident updated successfully'
    }
    #swagger.responses[400] = {
        description: 'Invalid input or missing data'
    }
    #swagger.responses[500] = {
        description: 'Internal server error'
    }
    #swagger.security = [{
        "EncryptedAuthToken": []
    }]
    */
    return await incidentsService.updateReportStatus(req, res, next);
  }

  async getIncidentLists(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get list of Incidents'
    #swagger.parameters['skip'] = {
                            in: 'query',
                            type:'integer',
                            description: 'results skip',
    } 
    #swagger.parameters['limit'] = {
                            in: 'query',
                            type:'integer',
                            description:'limit',
    } 
    #swagger.responses[200] = {
        description: 'Incident fetched successfully'
    }
    #swagger.responses[400] = {
        description: 'Invalid Channel ID'
    }
    #swagger.responses[500] = {
        description: 'Internal server error'
    }
    #swagger.security = [{
    "EncryptedAuthToken": []
    }]
    */
    return await incidentsService.getIncidentLists(req, res, next);
  }

  async deskAbsenceData(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get desk absence data'
    #swagger.parameters['skip'] = {
                            in: 'query',
                            type:'integer',
                            description: 'results skip',
    } 
    #swagger.parameters['limit'] = {
                            in: 'query',
                            type:'integer',
                            description:'limit',
    } 
    #swagger.parameters['search'] = {
                            in: 'query',
                            type:'string',
                            description:'provide search string',
    }
    #swagger.parameters['isExport'] = {
                            in: 'query',
                            type:'string',
                            description:'set to true to export all data without pagination',
    }
    #swagger.parameters['data'] = {
        in: 'body',
        description: 'Fields to update',
        required: true,
        schema: { $ref: "#/definitions/deskAbsenceData" }
    }
    #swagger.responses[200] = {
        description: 'Incident fetched successfully'
    }
    #swagger.responses[400] = {
        description: 'Invalid Channel ID'
    }
    #swagger.responses[500] = {
        description: 'Internal server error'
    }
    #swagger.security = [{
    "EncryptedAuthToken": []
    }]
    */
    return await incidentsService.deskAbsenceData(req, res, next);
  }

  async guardAbsenceData(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get guard absence data'
    #swagger.parameters['skip'] = {
                            in: 'query',
                            type:'integer',
                            description: 'results skip',
    } 
    #swagger.parameters['limit'] = {
                            in: 'query',
                            type:'integer',
                            description:'limit',
    } 
    #swagger.parameters['search'] = {
                            in: 'query',
                            type:'string',
                            description:'provide search string',
    }
    #swagger.parameters['isExport'] = {
                            in: 'query',
                            type:'string',
                            description:'set to true to export all data without pagination',
    }
    #swagger.parameters['data'] = {
        in: 'body',
        description: 'Fields to update',
        required: true,
        schema: { $ref: "#/definitions/guardAbsenceData" }
    }
    #swagger.responses[200] = {
        description: 'Incident fetched successfully'
    }
    #swagger.responses[400] = {
        description: 'Invalid Channel ID'
    }
    #swagger.responses[500] = {
        description: 'Internal server error'
    }
    #swagger.security = [{
    "EncryptedAuthToken": []
    }]
    */
    return await incidentsService.guardAbsenceData(req, res, next);
  }

  async getVehicleDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Vehicle Detection logs (tabular). Filters: startDate, endDate, nvrId/nvrIds, channelId/channelIds, severity, resolved, reportStatus, vehicleNumber, search. Paginated via skip/limit.'
    #swagger.parameters['skip'] = { in: 'query', type: 'integer' }
    #swagger.parameters['limit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string', description: 'Comma-separated NVR IDs' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string', description: 'Comma-separated channel IDs' }
    #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low','moderate','high'] }
    #swagger.parameters['resolved'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['reportStatus'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['vehicleNumber'] = { in: 'query', type: 'string', description: 'Partial match on vehicle number' }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'Vehicle detection logs fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getVehicleDetectionLogs(req, res, next);
  }

  async getVehicleCheckInOutLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Vehicle Check-In / Check-Out logs, one row per vehicle rather than per event. Each row shows the first check-in, custody, crossing counts and latest event time. With startDate/endDate, custody and counts use all crossings through endDate; vehicles still in custody carry forward from earlier days, alongside vehicles with activity in the selected range. Visits completed before startDate are excluded. Filters: startDate, endDate, nvrId/nvrIds, channelId/channelIds, severity, custody, search. Paginated via skip/limit.'
    #swagger.parameters['skip'] = { in: 'query', type: 'integer' }
    #swagger.parameters['limit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low','moderate','high'] }
    #swagger.parameters['custody'] = { in: 'query', type: 'string', enum: ['true','false'], description: 'true = still on site (checked in, not checked back out). Omit for both.' }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'vehicleCheckInOut logs fetched successfully' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getVehicleCheckInOutLogs(req, res, next);
  }

  async manualVehicleCheckout(req, res, next) {
    return await incidentsService.manualVehicleCheckout(req, res, next);
  }

  async getVehicleCheckInOutHistory(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Every crossing for one vehicle - the sub-rows behind an expanded row in the Vehicle Check-In / Check-Out log. Takes the vehicleKey returned by the list endpoint, so an unreadable-plate row expands to its own single event rather than to every other unreadable plate.'
    #swagger.parameters['vehicleKey'] = { in: 'query', required: true, type: 'string', description: 'From the list response. Either a plate, or the literal __unknown__ joined to the incident id by a colon.' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.responses[200] = { description: 'vehicleCheckInOut history fetched successfully' }
    #swagger.responses[400] = { description: 'vehicleKey missing or malformed' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getVehicleCheckInOutHistory(req, res, next);
  }

  async getVehicleCheckInOutNumbers(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Distinct vehicle numbers seen in Vehicle Check-In / Check-Out (vehicleCheckInOut) incidents - the option list behind the plate filter on that page. Separate from the Car Model Detection numbers endpoint. Honours the same nvrIds / channelIds / startDate / endDate filters as the log list. Optional search narrows the list server-side.'
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'vehicleCheckInOut vehicle numbers fetched successfully' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getVehicleCheckInOutNumbers(req, res, next);
  }

  async getCarModelDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Car Model Detection (carModelDetection) logs (tabular). Filters: startDate, endDate, nvrId/nvrIds, channelId/channelIds, severity, resolved, reportStatus, model_name, vehicleNumber, search. Paginated via skip/limit.'
    #swagger.parameters['skip'] = { in: 'query', type: 'integer' }
    #swagger.parameters['limit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low','moderate','high'] }
    #swagger.parameters['resolved'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['reportStatus'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['model_name'] = { in: 'query', type: 'string', description: 'Partial match on detected model name' }
    #swagger.parameters['vehicleNumber'] = { in: 'query', type: 'string', description: 'Case-insensitive partial match on vehicle number' }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'Car model detection logs fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getCarModelDetectionLogs(req, res, next);
  }

  async getCylinderDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Cylinder Detection logs. Filters: startDate, endDate, nvrId/nvrIds, channelId/channelIds, severity, resolved, reportStatus, status, minCount, maxCount, minStackHeight, maxStackHeight and search. Paginated via skip/limit.'
    #swagger.parameters['skip'] = { in: 'query', type: 'integer' }
    #swagger.parameters['limit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low','moderate','high'] }
    #swagger.parameters['resolved'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['reportStatus'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['status'] = { in: 'query', type: 'string' }
    #swagger.parameters['minCount'] = { in: 'query', type: 'number' }
    #swagger.parameters['maxCount'] = { in: 'query', type: 'number' }
    #swagger.parameters['minStackHeight'] = { in: 'query', type: 'number' }
    #swagger.parameters['maxStackHeight'] = { in: 'query', type: 'number' }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'Cylinder detection logs fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getCylinderDetectionLogs(req, res, next);
  }

  async getCarModelVehicleNumbers(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get all distinct, non-empty vehicle numbers from carModelDetection incidents for the authenticated user. No date or channel filters are applied.'
    #swagger.responses[200] = { description: 'Car model vehicle numbers fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getCarModelVehicleNumbers(req, res, next);
  }

  async updateCarModelDetectionDetails(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Sync the reference image to the car model catalog service, then update local car model detection details.'
    #swagger.parameters['id'] = { in: 'path', type: 'string', required: true }
    #swagger.parameters['data'] = {
      in: 'body',
      required: true,
      schema: {
        model_name: 'City',
        company: 'Honda',
        year: 2022
      }
    }
    #swagger.responses[200] = { description: 'Car model details updated successfully' }
    #swagger.responses[400] = { description: 'Validation error' }
    #swagger.responses[404] = { description: 'Incident not found' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.updateCarModelDetectionDetails(req, res, next);
  }

  async getVehicleNumbers(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get the full distinct list of vehicle numbers captured in vehicleDetection incidents for the authenticated user.'
    #swagger.responses[200] = { description: 'Vehicle numbers fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getVehicleNumbers(req, res, next);
  }

  async getConveyorDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Conveyor Detection logs (tabular). Filters: startDate, endDate, nvrId/nvrIds, channelId/channelIds, severity, resolved, reportStatus, status (ON|OFF), search. Paginated via skip/limit.'
    #swagger.parameters['skip'] = { in: 'query', type: 'integer' }
    #swagger.parameters['limit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low','moderate','high'] }
    #swagger.parameters['resolved'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['reportStatus'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['status'] = { in: 'query', type: 'string', enum: ['ON','OFF'] }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'Conveyor detection logs fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getConveyorDetectionLogs(req, res, next);
  }

  async getCrusherDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Crusher Detection logs (tabular). Filters: startDate, endDate, nvrId/nvrIds, channelId/channelIds, severity, resolved, reportStatus, status (ON|OFF), search. Paginated via skip/limit.'
    #swagger.parameters['skip'] = { in: 'query', type: 'integer' }
    #swagger.parameters['limit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low','moderate','high'] }
    #swagger.parameters['resolved'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['reportStatus'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['status'] = { in: 'query', type: 'string', enum: ['ON','OFF'] }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'Crusher detection logs fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getCrusherDetectionLogs(req, res, next);
  }

  async getWaterSpillageDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Water Spillage Detection logs (tabular). Filters: startDate, endDate, nvrId/nvrIds, channelId/channelIds, severity, resolved, reportStatus, status (DETECTED|CLEAR), search. Paginated via skip/limit.'
    #swagger.parameters['skip'] = { in: 'query', type: 'integer' }
    #swagger.parameters['limit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low','moderate','high'] }
    #swagger.parameters['resolved'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['reportStatus'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['status'] = { in: 'query', type: 'string', enum: ['DETECTED','CLEAR'] }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'Water spillage detection logs fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getWaterSpillageDetectionLogs(req, res, next);
  }

  async getFireSmokeDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Fire and Smoke Detection logs. Filters: startDate, endDate, nvrId/nvrIds, channelId/channelIds, severity, resolved, reportStatus, search. Paginated via skip/limit.'
    #swagger.parameters['skip'] = { in: 'query', type: 'integer' }
    #swagger.parameters['limit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low','moderate','high'] }
    #swagger.parameters['resolved'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['reportStatus'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'Fire and smoke detection logs fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getFireSmokeDetectionLogs(req, res, next);
  }

  async getPersonFallSickDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Person Fall/Sick Detection logs. Filters: startDate, endDate, nvrId/nvrIds, channelId/channelIds, severity, resolved, reportStatus, search. Paginated via skip/limit.'
    #swagger.parameters['skip'] = { in: 'query', type: 'integer' }
    #swagger.parameters['limit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', format: 'date-time' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', format: 'date-time' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string', description: 'Comma-separated NVR IDs' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string', description: 'Comma-separated channel IDs' }
    #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low', 'moderate', 'high'] }
    #swagger.parameters['resolved'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['reportStatus'] = { in: 'query', type: 'string' }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'Person fall/sick detection logs fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getPersonFallSickDetectionLogs(req, res, next);
  }

  async getPitBarricadeDetectionLogs(req, res, next) {
    return incidentsService.getPitBarricadeDetectionLogs(req, res, next);
  }

  async getWorkingAtHeightDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Working at Height Detection logs.'
    #swagger.security = [{ "EncryptedAuthToken": [] }] */
    return incidentsService.getWorkingAtHeightDetectionLogs(req, res, next);
  }

  async getOilLeakageDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Oil Leakage Detection logs.'
    #swagger.security = [{ "EncryptedAuthToken": [] }] */
    return incidentsService.getOilLeakageDetectionLogs(req, res, next);
  }

  async getEquipmentOilLeakageDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Equipment Oil Leakage Detection logs.'
    #swagger.security = [{ "EncryptedAuthToken": [] }] */
    return incidentsService.getEquipmentOilLeakageDetectionLogs(req, res, next);
  }

  async getVehicleFuelOilLeakageDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Vehicle Fuel/Oil Leakage Detection logs.'
    #swagger.security = [{ "EncryptedAuthToken": [] }] */
    return incidentsService.getVehicleFuelOilLeakageDetectionLogs(req, res, next);
  }

  async getUnauthorizedParkingDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Unauthorized Parking Detection logs.'
    #swagger.security = [{ "EncryptedAuthToken": [] }] */
    return incidentsService.getUnauthorizedParkingDetectionLogs(req, res, next);
  }

  async getGunnyBagsMaterialsWrongLocationDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Gunny Bags/Materials Wrong Location Detection logs.'
    #swagger.security = [{ "EncryptedAuthToken": [] }] */
    return incidentsService.getGunnyBagsMaterialsWrongLocationDetectionLogs(req, res, next);
  }

  async getSandDustWasteScrapDisposalDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Sand, Dust, Waste and Scrap Disposal Detection logs.'
    #swagger.security = [{ "EncryptedAuthToken": [] }] */
    return incidentsService.getSandDustWasteScrapDisposalDetectionLogs(req, res, next);
  }

  async getUnauthorizedAnimalEntryDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Unauthorized Animal Entry Detection logs.'
    #swagger.security = [{ "EncryptedAuthToken": [] }] */
    return incidentsService.getUnauthorizedAnimalEntryDetectionLogs(req, res, next);
  }

  async getSpillsDirtyMessyAreasDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Spills, Dirty or Messy Areas Detection logs.'
    #swagger.security = [{ "EncryptedAuthToken": [] }] */
    return incidentsService.getSpillsDirtyMessyAreasDetectionLogs(req, res, next);
  }

  async getBoxPackingDetectionLogs(req, res, next) {
    return incidentsService.getBoxPackingDetectionLogs(req, res, next);
  }

  async getHygieneSanitationFoodSafetyDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Hygiene, Sanitation & Food Safety Detection logs, including categories and violations.'
    #swagger.security = [{ "EncryptedAuthToken": [] }] */
    return incidentsService.getHygieneSanitationFoodSafetyDetectionLogs(req, res, next);
  }

  async getLightingVisibilitySiteConditionsDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Lighting / Visibility / Site Conditions Detection logs.'
    #swagger.security = [{ "EncryptedAuthToken": [] }] */
    return incidentsService.getLightingVisibilitySiteConditionsDetectionLogs(req, res, next);
  }

  async getLoadingUnloadingStockCountingLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Loading/Unloading Stock Counting Detection logs. direction filters individual movements before vehicle aggregation, pagination and summary totals.'
    #swagger.parameters['direction'] = { in: 'query', type: 'string', enum: ['all', 'loading', 'unloading'] }
    #swagger.security = [{ "EncryptedAuthToken": [] }] */
    return incidentsService.getLoadingUnloadingStockCountingLogs(req, res, next);
  }

  async getLoadingUnloadingStockCountingVehicleNumbers(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Distinct vehicle numbers from loading/unloading stock-counting incidents. Supports search, date range, NVR and camera filters.'
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'Stock-counting vehicle numbers fetched successfully' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return incidentsService.getLoadingUnloadingStockCountingVehicleNumbers(req, res, next);
  }

  async getLoadingUnloadingStockCountingBoxTypes(req, res, next) {
    return incidentsService.getLoadingUnloadingStockCountingBoxTypes(req, res, next);
  }

  async getLoadingUnloadingStockCountingAnalytics(req, res, next) {
    return incidentsService.getLoadingUnloadingStockCountingAnalytics(req, res, next);
  }

  async getUniformDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
       #swagger.description = 'Uniform detection logs with NVR, camera, severity and date filters'
         #swagger.security = [{ "EncryptedAuthToken": [] }]
         #swagger.parameters['nvrIds'] = { in: 'query', type: 'string', description: 'Comma-separated NVR IDs' }
         #swagger.parameters['channelIds'] = { in: 'query', type: 'string', description: 'Comma-separated camera IDs' }
         #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low', 'moderate', 'high'] }
         #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD in the configured timezone' }
         #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD in the configured timezone' }
         #swagger.parameters['skip'] = { in: 'query', type: 'integer', default: 0 }
         #swagger.parameters['limit'] = { in: 'query', type: 'integer', default: 10 }
      */
    return incidentsService.getUniformDetectionLogs(req, res, next);
  }

  async getBlurredCameraDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Blurred Camera Detection logs.'
    #swagger.security = [{ "EncryptedAuthToken": [] }] */
    return incidentsService.getBlurredCameraDetectionLogs(req, res, next);
  }

  async getUnauthorizedAccessLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Unauthorized Access logs (tabular). Filters: startDate, endDate, nvrId/nvrIds, channelId/channelIds, severity, resolved, reportStatus, search. Paginated via skip/limit.'
    #swagger.parameters['skip'] = { in: 'query', type: 'integer' }
    #swagger.parameters['limit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low','moderate','high'] }
    #swagger.parameters['resolved'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['reportStatus'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'Unauthorized access logs fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getUnauthorizedAccessLogs(req, res, next);
  }

  async getDoorDetectionLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Door Detection logs.' */
    return await incidentsService.getDoorDetectionLogs(req, res, next);
  }

  async getVehicleCountLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Vehicle Count (countVehicles) logs (tabular). Filters: startDate, endDate, nvrId/nvrIds, channelId/channelIds, severity, resolved, reportStatus, minCount, maxCount, search. Paginated via skip/limit.'
    #swagger.parameters['skip'] = { in: 'query', type: 'integer' }
    #swagger.parameters['limit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low','moderate','high'] }
    #swagger.parameters['resolved'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['reportStatus'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['minCount'] = { in: 'query', type: 'integer' }
    #swagger.parameters['maxCount'] = { in: 'query', type: 'integer' }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'Vehicle count logs fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getVehicleCountLogs(req, res, next);
  }

    async getPersonCountLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Person Count (countPersons) logs (tabular). Filters: startDate, endDate, nvrId/nvrIds, channelId/channelIds, severity, resolved, reportStatus, minCount, maxCount, search. Paginated via skip/limit.'
    #swagger.parameters['skip'] = { in: 'query', type: 'integer' }
    #swagger.parameters['limit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low','moderate','high'] }
    #swagger.parameters['resolved'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['reportStatus'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['minCount'] = { in: 'query', type: 'integer' }
    #swagger.parameters['maxCount'] = { in: 'query', type: 'integer' }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'Person count logs fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getPersonCountLogs(req, res, next);
  }

  async getLineCrossingLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Line Crossing logs (tabular). Filters: startDate, endDate, nvrId/nvrIds, channelId/channelIds, severity, resolved, reportStatus, type, minEntry, maxEntry, minExit, maxExit, search. Paginated via skip/limit.'
    #swagger.parameters['skip'] = { in: 'query', type: 'integer' }
    #swagger.parameters['limit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['severity'] = { in: 'query', type: 'string', enum: ['low','moderate','high'] }
    #swagger.parameters['resolved'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['reportStatus'] = { in: 'query', type: 'boolean' }
    #swagger.parameters['type'] = { in: 'query', type: 'string', description: 'Filter by line-crossing direction bucket: entry, exit, or all' }
    #swagger.parameters['minEntry'] = { in: 'query', type: 'integer' }
    #swagger.parameters['maxEntry'] = { in: 'query', type: 'integer' }
    #swagger.parameters['minExit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['maxExit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['minAtoB'] = { in: 'query', type: 'integer', deprecated: true }
    #swagger.parameters['maxAtoB'] = { in: 'query', type: 'integer', deprecated: true }
    #swagger.parameters['minBtoA'] = { in: 'query', type: 'integer', deprecated: true }
    #swagger.parameters['maxBtoA'] = { in: 'query', type: 'integer', deprecated: true }
    #swagger.parameters['search'] = { in: 'query', type: 'string' }
    #swagger.responses[200] = { description: 'Line crossing logs fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getLineCrossingLogs(req, res, next);
  }

  async deleteLineCrossingLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Delete Line Crossing logs using the same filters as the logs endpoint. Set all=true to delete all line crossing logs for the authenticated admin.'
    #swagger.parameters['all'] = { in: 'query', type: 'boolean', description: 'When true, delete all line crossing logs for the authenticated admin' }
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string' }
    #swagger.parameters['type'] = { in: 'query', type: 'string', description: 'Filter by line-crossing direction bucket: entry, exit, or all' }
    #swagger.parameters['minEntry'] = { in: 'query', type: 'integer' }
    #swagger.parameters['maxEntry'] = { in: 'query', type: 'integer' }
    #swagger.parameters['minExit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['maxExit'] = { in: 'query', type: 'integer' }
    #swagger.parameters['minAtoB'] = { in: 'query', type: 'integer', deprecated: true }
    #swagger.parameters['maxAtoB'] = { in: 'query', type: 'integer', deprecated: true }
    #swagger.parameters['minBtoA'] = { in: 'query', type: 'integer', deprecated: true }
    #swagger.parameters['maxBtoA'] = { in: 'query', type: 'integer', deprecated: true }
    #swagger.responses[200] = { description: 'Line crossing logs deleted successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.deleteLineCrossingLogs(req, res, next);
  }

  async getDeskAbsenceLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Desk Absence time-series grouped by camera. Set mode to images to return paginated events with snapshots.'
    #swagger.parameters['data'] = {
      in: 'body',
      description: 'Filter parameters',
      required: false,
      schema: { $ref: "#/definitions/DeskAbsenceLogsFilter" }
    }
    #swagger.responses[200] = { description: 'Desk absence logs fetched successfully' }
    #swagger.responses[400] = { description: 'Validation error' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getDeskAbsenceLogs(req, res, next);
  }

  async getGuardSleepingLogs(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get Guard Sleeping (guardSleeping) incident logs, paginated, newest first. Each record is a single detection event with isSleeping, Image, timeOfIncident, plus nvrData and channelData.'
    #swagger.parameters['data'] = {
      in: 'body',
      description: 'Filter parameters. isSleeping (boolean, optional) filters to only sleeping / only awake events.',
      required: false,
      schema: { $ref: "#/definitions/DeskAbsenceLogsFilter" }
    }
    #swagger.responses[200] = { description: 'Guard sleeping logs fetched successfully' }
    #swagger.responses[400] = { description: 'Validation error' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getGuardSleepingLogs(req, res, next);
  }

  async getDeskAbsenceZoneNames(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get unique zone names for desk absence logs filtering'
    #swagger.parameters['startDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['endDate'] = { in: 'query', type: 'string', description: 'YYYY-MM-DD' }
    #swagger.parameters['nvrId'] = { in: 'query', type: 'string' }
    #swagger.parameters['nvrIds'] = { in: 'query', type: 'string', description: 'Comma-separated NVR IDs' }
    #swagger.parameters['channelId'] = { in: 'query', type: 'string' }
    #swagger.parameters['channelIds'] = { in: 'query', type: 'string', description: 'Comma-separated channel IDs' }
    #swagger.responses[200] = { description: 'Zone names fetched successfully' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getDeskAbsenceZoneNames(req, res, next);
  }

  async deleteIncidentsByAdminAndDateRange(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Queue deletion of incidents for authenticated admin, optionally filtered by date range. Deletion is processed asynchronously. All associated images are deleted from storage.'
    #swagger.parameters['data'] = {
      in: 'body',
      description: 'Deletion parameters',
      required: true,
      schema: { $ref: "#/definitions/deleteIncidentsByAdminAndDateRange" }
    }
    #swagger.responses[202] = { description: 'Deletion job queued successfully' }
    #swagger.responses[400] = { description: 'Invalid parameters' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.deleteIncidentsByAdminAndDateRange(req, res, next);
  }

  async getDeletionJobStatus(req, res, next) {
    /* #swagger.tags = ['Incidents']
    #swagger.description = 'Get status of a deletion job'
    #swagger.parameters['jobId'] = { in: 'path', type: 'string', required: true, description: 'Deletion job ID' }
    #swagger.responses[200] = { description: 'Job status fetched successfully' }
    #swagger.responses[404] = { description: 'Job not found' }
    #swagger.responses[500] = { description: 'Internal server error' }
    #swagger.security = [{ "EncryptedAuthToken": [] }]
    */
    return await incidentsService.getDeletionJobStatus(req, res, next);
  }
}

export default new IncidentsController();
