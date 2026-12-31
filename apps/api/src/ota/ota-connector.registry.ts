import { Injectable } from "@nestjs/common";
import { OtaConnector } from "./ota-connector";

@Injectable()
export class OtaConnectorRegistry {
  private readonly connectors = new Map<string, OtaConnector>();

  register(connector: OtaConnector): void {
    if (this.connectors.has(connector.channelCode)) {
      throw new Error(`An OTA connector is already registered for ${connector.channelCode}`);
    }
    this.connectors.set(connector.channelCode, connector);
  }

  get(channelCode: string): OtaConnector | undefined {
    return this.connectors.get(channelCode);
  }
}
