import { Request, Response } from "express";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { AuthorizationService } from "./authorization.service";

describe("AuthController login cookies", () => {
  const cookie = jest.fn();
  const authService = {
    login: jest.fn().mockResolvedValue({
      token: "session-token",
      userId: "staff-id",
      resortId: "resort-id",
      scope: "resort",
      expiresAt: new Date("2030-01-01T00:00:00.000Z"),
    }),
  };
  const authorization = {
    forSession: jest.fn().mockResolvedValue({ roles: [], permissions: [] }),
  };
  const controller = new AuthController(
    authService as unknown as AuthService,
    authorization as unknown as AuthorizationService,
  );
  const request = {
    ip: "127.0.0.1",
    headers: { "user-agent": "test" },
  } as unknown as Request;
  const setHeader = jest.fn();
  const response = { cookie, setHeader } as unknown as Response;
  const previousNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    cookie.mockClear();
    authService.login.mockClear();
    authorization.forSession.mockClear();
    setHeader.mockClear();
  });

  afterAll(() => {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  });

  it("uses secure cross-site cookies in production", async () => {
    process.env.NODE_ENV = "production";

    await controller.login(
      { email: "staff@example.test", password: "password" },
      request,
      response,
    );

    expect(cookie).toHaveBeenNthCalledWith(
      1,
      "castouri_session",
      "session-token",
      expect.objectContaining({ secure: true, sameSite: "none", httpOnly: true }),
    );
    expect(cookie).toHaveBeenNthCalledWith(
      2,
      "castouri_csrf",
      expect.any(String),
      expect.objectContaining({ secure: true, sameSite: "none", httpOnly: false }),
    );
    expect(setHeader).toHaveBeenCalledWith("X-CSRF-Token", cookie.mock.calls[1][1]);
  });

  it("keeps cookies strict outside production", async () => {
    process.env.NODE_ENV = "development";

    await controller.login(
      { email: "staff@example.test", password: "password" },
      request,
      response,
    );

    expect(cookie).toHaveBeenNthCalledWith(
      1,
      "castouri_session",
      "session-token",
      expect.objectContaining({ secure: false, sameSite: "strict" }),
    );
    expect(cookie).toHaveBeenNthCalledWith(
      2,
      "castouri_csrf",
      expect.any(String),
      expect.objectContaining({ secure: false, sameSite: "strict" }),
    );
  });
});
