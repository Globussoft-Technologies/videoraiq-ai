import express from "express";
import {
  deleteIntelligencePerson,
  listIntelligenceVisits,
  saveIntelligenceMerge,
  saveIntelligenceVisit,
  searchIntelligence,
} from "./personIntelligence.service.js";

const router = express.Router();
router.get("/", listIntelligenceVisits);
router.post("/visits", saveIntelligenceVisit);
router.post("/merges", saveIntelligenceMerge);
router.post("/search", searchIntelligence);
router.post("/delete", deleteIntelligencePerson);

export default router;
