import express from "express";
import { getMovement, saveVisit } from "./movement.service.js";

// Person Movement Tracking. Mounted at /api/v2/movement behind verifyToken.
const router = express.Router();

router.post("/visits", saveVisit); // API 1: the AI sends visits
router.get("/", getMovement); // API 2: Movement History page

export default router;
