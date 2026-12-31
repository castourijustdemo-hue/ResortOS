import { BadRequestException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../common/database/prisma.service";

const MIME_TYPES = new Map([
  ["image/jpeg", { mediaType: "image", extension: ".jpg" }],
  ["image/png", { mediaType: "image", extension: ".png" }],
  ["image/webp", { mediaType: "image", extension: ".webp" }],
  ["image/gif", { mediaType: "image", extension: ".gif" }],
  ["image/avif", { mediaType: "image", extension: ".avif" }],
  ["video/mp4", { mediaType: "video", extension: ".mp4" }],
  ["video/webm", { mediaType: "video", extension: ".webm" }],
  ["video/quicktime", { mediaType: "video", extension: ".mov" }],
]);
const MAX_FILE_BYTES = 20 * 1024 * 1024;

@Injectable()
export class WebsiteMediaService {
  constructor(private readonly prisma: PrismaService) {}

  async upload(resortId: string, file: Express.Multer.File, altText?: string) {
    if (!file || file.size === 0 || file.size > MAX_FILE_BYTES) {
      throw new BadRequestException("Choose a media file up to 20 MB");
    }
    const media = MIME_TYPES.get(file.mimetype);
    if (!media) throw new BadRequestException("Unsupported image or video type");
    const { endpoint, bucket, accessKeyId, secretAccessKey, publicBaseUrl } = this.storageConfig();
    const key = `${resortId}/${randomUUID()}${media.extension}`;
    const client = new S3Client({
      endpoint,
      region: process.env.S3_REGION || "us-east-1",
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: file.buffer,
          ContentLength: file.size,
          ContentType: file.mimetype,
        }),
      );
    } finally {
      client.destroy();
    }
    return this.prisma.websiteAsset.create({
      data: {
        resortId,
        name: file.originalname.slice(0, 180),
        url: `${publicBaseUrl.replace(/\/+$/, "")}/${key}`,
        mediaType: media.mediaType,
        altText: altText?.trim() || null,
      },
    });
  }

  async delete(resortId: string, assetId: string) {
    const result = await this.prisma.websiteAsset.updateMany({
      where: { id: assetId, resortId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (result.count !== 1) throw new BadRequestException("Media asset not found");
  }

  private storageConfig() {
    const endpoint = process.env.S3_ENDPOINT;
    const bucket = process.env.S3_BUCKET;
    const accessKeyId = process.env.S3_ACCESS_KEY_ID;
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
    const publicBaseUrl = process.env.S3_PUBLIC_BASE_URL;
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey || !publicBaseUrl) {
      throw new ServiceUnavailableException("S3-compatible media storage is not configured");
    }
    return { endpoint, bucket, accessKeyId, secretAccessKey, publicBaseUrl };
  }
}
