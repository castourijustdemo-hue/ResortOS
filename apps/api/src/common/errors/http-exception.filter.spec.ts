import { HttpExceptionFilter } from "./http-exception.filter";

describe("HttpExceptionFilter", () => {
  it("returns a stable error response", () => {
    const logger = { error: jest.fn() };
    const filter = new HttpExceptionFilter(logger as never);
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const response = { status };
    const request = {
      url: "/api/v1/test",
      headers: { "x-correlation-id": "test-id" },
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    };

    filter.catch(new Error("failure"), host as never);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 500,
        correlationId: "test-id",
        path: "/api/v1/test",
      }),
    );
  });
});
