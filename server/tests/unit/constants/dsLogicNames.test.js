import { describe, expect, it } from "vitest";
import {
  DETECTION_MODES_MAP,
  DS_DETECTOR_BY_MODE,
  DS_LOGIC_BY_MODE,
  dsLogicNamesFor,
} from "../../../constants/detectionTypes.js";

// Subscription recovery resumes each saved detector by dsLogicNamesFor(); an
// empty answer fails that entry forever and keeps the whole account paused
// after a renewal (seen in prod for fire/smoke and sleep detection).
describe("dsLogicNamesFor", () => {
  it("names every detector that DS can address individually", () => {
    const unnamed = Object.keys(DETECTION_MODES_MAP).filter((type) =>
      DETECTION_MODES_MAP[type].some((mode) => DS_DETECTOR_BY_MODE[mode]) && !dsLogicNamesFor(type).length);
    expect(unnamed).toEqual([]);
  });

  it("resumes fire/smoke and sleep detection by their DS names", () => {
    expect(dsLogicNamesFor("fireSmokeDetectionSettings")).toEqual(["fireSmokeDetectionSettings"]);
    expect(dsLogicNamesFor("guardSleepingDetectionSettings")).toEqual(["sleepActivitySettings"]);
  });

  it("differs from the detector names only where DS really does", () => {
    const differences = Object.keys(DS_LOGIC_BY_MODE).filter((mode) => DS_LOGIC_BY_MODE[mode] !== DS_DETECTOR_BY_MODE[mode]);
    expect(differences).toEqual(["personMovementSettings"]);
    expect(dsLogicNamesFor("personMovementSettings")).toEqual(["person_movement"]);
  });
});
