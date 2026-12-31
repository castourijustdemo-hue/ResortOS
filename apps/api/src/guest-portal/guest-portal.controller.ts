import {
  Body,
  Controller,
  Get,
  Headers,
  Header,
  Post,
  Patch,
  Version,
  UseGuards,
} from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { GuestPortalService } from "./guest-portal.service";

@ApiTags("guest-portal")
@ApiBearerAuth()
@Controller("guest-portal")
@UseGuards(ThrottlerGuard)
export class GuestPortalController {
  constructor(private readonly portal: GuestPortalService) {}

  @Get("stay")
  @Version("1")
  @Header("Cache-Control", "no-store")
  @Header("Referrer-Policy", "no-referrer")
  @ApiOperation({ summary: "Read a stay using its secure guest portal access link" })
  stay(
    @Headers("authorization") authorization: string | undefined,
    @Headers("accept-language") language?: string,
  ) {
    const locale = language?.split(",")[0]?.split("-")[0];
    return this.portal.stay(authorization, locale);
  }

  @Patch("registration")
  @Version("1")
  @Header("Cache-Control", "no-store")
  @Header("Referrer-Policy", "no-referrer")
  @ApiOperation({ summary: "Update guest pre-arrival registration details" })
  registration(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    return this.portal.updateRegistration(authorization, body);
  }

  @Post("requests")
  @Version("1")
  @Header("Cache-Control", "no-store")
  @Header("Referrer-Policy", "no-referrer")
  @ApiOperation({ summary: "Create an idempotent guest service request or reception enquiry" })
  createRequest(
    @Headers("authorization") authorization: string | undefined,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    return this.portal.createRequest(authorization, body, idempotencyKey);
  }

  @Post("feedback")
  @Version("1")
  @Header("Cache-Control", "no-store")
  @Header("Referrer-Policy", "no-referrer")
  @ApiOperation({ summary: "Submit guest feedback for the linked reservation" })
  feedback(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    return this.portal.submitFeedback(authorization, body);
  }
}
