import { Module } from "@nestjs/common";
import { DatabaseModule } from "../common/database/database.module";
import { AuthModule } from "../auth/auth.module";
import { PlatformModule } from "../platform/platform.module";
import { WebsiteController } from "./website.controller";
import { WebsiteService } from "./website.service";
import { WebsiteMediaService } from "./website-media.service";

@Module({
  imports: [DatabaseModule, AuthModule, PlatformModule],
  controllers: [WebsiteController],
  providers: [WebsiteService, WebsiteMediaService],
})
export class WebsiteModule {}
