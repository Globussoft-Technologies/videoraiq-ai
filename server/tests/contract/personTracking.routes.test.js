import jwt from "jsonwebtoken";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { extendConfigForV2Router } from "../helpers/v2RouterConfig.js";

extendConfigForV2Router();

const { default: config } = await import("config");
const { buildApp } = await import("../helpers/app.js");
const { default: routes } = await import("../../routes/index.js");
const app = buildApp((expressApp) => expressApp.use("/api", routes));
const token = jwt.sign({ service: "python-backend" }, config.get("Backend.token"));

describe.each(["v1", "v2"])("anonymous person-tracking ingest on %s", (version) => {
  const path = `/api/${version}/person-tracking/visits`;

  it("requires a token", async () => {
    const response = await request(app).post(path).send({});
    expect(response.status).toBe(401);
  });

  it("validates the visit body after authenticating the AI service", async () => {
    const response = await request(app).post(path).set("x-access-token", token).send({});

    expect(response.status).toBe(400);
    expect(response.body.body?.message ?? response.body.message).toContain('"visitId" is required');
  });
});

describe("existing v2 Movement History routes", () => {
  it.each([
    ["/api/v2/movement/visits", '"visitId" is required'],
    ["/api/v2/person-intelligence/visits", '"adminId" is required'],
  ])("authenticates and validates POST %s", async (path, validationError) => {
    const unauthenticated = await request(app).post(path).send({});
    expect(unauthenticated.status).toBe(401);

    const response = await request(app).post(path).set("x-access-token", token).send({});
    expect(response.status).toBe(400);
    expect(response.body.body.message).toContain(validationError);
  });

  it.each([
    "/api/v2/movement",
    "/api/v2/movement/people",
    "/api/v2/person-intelligence",
  ])("keeps GET %s behind authentication", async (path) => {
    const response = await request(app).get(path);
    expect(response.status).toBe(401);
  });
});
