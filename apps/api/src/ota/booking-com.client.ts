import { BadGatewayException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { XMLParser, XMLValidator } from "fast-xml-parser";

export type BookingComCredentials = {
  clientId: string;
  clientSecret: string;
  environment: "test" | "production";
};

const TOKEN_URL =
  "https://connectivity-authentication.booking.com/token-based-authentication/exchange";
const SUPPLY_URL = "https://supply-xml.booking.com";

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseTagValue: false,
  processEntities: false,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function containsXmlError(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsXmlError);
  if (!isRecord(value)) return false;
  return Object.entries(value).some(
    ([key, child]) =>
      key.toLowerCase() === "errors" || key.toLowerCase() === "error" || containsXmlError(child),
  );
}

function countXmlRooms(value: unknown): number {
  if (Array.isArray(value)) return value.reduce((count, item) => count + countXmlRooms(item), 0);
  if (!isRecord(value)) return 0;
  return Object.entries(value).reduce(
    (count, [key, child]) =>
      count +
      (key.toLowerCase() === "room" ? (Array.isArray(child) ? child.length : 1) : 0) +
      countXmlRooms(child),
    0,
  );
}

function providerError(status: number): never {
  if (status === 401 || status === 403) {
    throw new BadGatewayException("Booking.com rejected the credentials or property access");
  }
  if (status === 429 || status >= 500) {
    throw new ServiceUnavailableException("Booking.com is temporarily unavailable; retry later");
  }
  throw new BadGatewayException(`Booking.com returned HTTP ${status}`);
}

@Injectable()
export class BookingComClient {
  async verifyTestProperty(
    credentials: BookingComCredentials,
    externalPropertyId: string,
  ): Promise<{ propertyId: string; roomCount: number }> {
    if (credentials.environment !== "test") {
      throw new ServiceUnavailableException(
        "Only Booking.com test credentials can be verified through this endpoint",
      );
    }
    if (!/^\d{1,20}$/.test(externalPropertyId)) {
      throw new BadGatewayException("Booking.com property ID must contain only digits");
    }

    const token = await this.createToken(credentials);
    const response = await fetch(`${SUPPLY_URL}/hotels/xml/rooms`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/xml",
        Accept: "application/xml",
      },
      body: `<request><hotel_id>${externalPropertyId}</hotel_id></request>`,
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) providerError(response.status);

    const xml = await response.text();
    const validation = XMLValidator.validate(xml);
    if (validation !== true) {
      throw new BadGatewayException("Booking.com returned an invalid XML response");
    }
    const parsed: unknown = xmlParser.parse(xml);
    if (containsXmlError(parsed)) {
      throw new BadGatewayException("Booking.com did not authorize access to the test property");
    }

    return { propertyId: externalPropertyId, roomCount: countXmlRooms(parsed) };
  }

  private async createToken(credentials: BookingComCredentials): Promise<string> {
    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) providerError(response.status);

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new BadGatewayException("Booking.com returned an invalid authentication response");
    }
    if (!isRecord(payload) || typeof payload.jwt !== "string" || !payload.jwt) {
      throw new BadGatewayException("Booking.com authentication response did not contain a token");
    }
    return payload.jwt;
  }
}
