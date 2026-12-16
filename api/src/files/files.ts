import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import { config } from '../config';
import { Db } from '../db/db';

const ALLOWED =
  /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain|text\/csv|application\/zip|application\/vnd\.openxmlformats-officedocument\.[a-z.]+)$/;
const MAX = 25 * 1024 * 1024;

/** Uploads go straight from the browser to S3 with a presigned PUT; the API only signs and then
 * checks the stored object's size before marking the file ready. */
@Injectable()
export class Files {
  private s3 = new S3Client({
    endpoint: config.s3.endpoint,
    region: config.s3.region,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.s3.accessKey,
      secretAccessKey: config.s3.secretKey,
    },
  });
  private signer = new S3Client({
    endpoint: config.s3.publicEndpoint,
    region: config.s3.region,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.s3.accessKey,
      secretAccessKey: config.s3.secretKey,
    },
  });

  constructor(private db: Db) {}

  async ensureBucket() {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: config.s3.bucket }));
    } catch {
      await this.s3.send(new CreateBucketCommand({ Bucket: config.s3.bucket }));
    }
  }

  async presign(
    userId: string,
    workspaceId: string,
    channelId: string,
    name: string,
    size: number,
    contentType: string,
  ) {
    if (!ALLOWED.test(contentType))
      throw new BadRequestException('file type not allowed');
    if (size < 1 || size > MAX)
      throw new BadRequestException('files must be 1 byte to 25 MB');
    const key = `${workspaceId}/${channelId}/${randomUUID()}/${name.replace(/[^\w.-]+/g, '_').slice(0, 120)}`;
    const f = await this.db.one(
      'INSERT INTO files (workspace_id, channel_id, object_key, name, size_bytes, content_type, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [workspaceId, channelId, key, name, size, contentType, userId],
    );
    const url = await getSignedUrl(
      this.signer,
      new PutObjectCommand({
        Bucket: config.s3.bucket,
        Key: key,
        ContentType: contentType,
        ContentLength: size,
      }),
      { expiresIn: 300 },
    );
    return {
      fileId: f.id,
      uploadUrl: url,
      headers: { 'Content-Type': contentType },
    };
  }

  async complete(userId: string, fileId: string) {
    const f = await this.db.one(
      'SELECT * FROM files WHERE id = $1 AND uploaded_by = $2',
      [fileId, userId],
    );
    if (!f) throw new NotFoundException('file not found');
    const head = await this.s3
      .send(
        new HeadObjectCommand({ Bucket: config.s3.bucket, Key: f.object_key }),
      )
      .catch(() => null);
    if (!head || Number(head.ContentLength) !== Number(f.size_bytes))
      throw new BadRequestException(
        'upload missing or size differs from what was declared',
      );
    return this.db.one(
      "UPDATE files SET status = 'ready' WHERE id = $1 RETURNING id, name, size_bytes, content_type, status, channel_id",
      [fileId],
    );
  }

  async download(fileId: string) {
    const f = await this.db.one(
      "SELECT object_key, name, workspace_id FROM files WHERE id = $1 AND status = 'ready'",
      [fileId],
    );
    if (!f) throw new NotFoundException('file not found');
    const url = await getSignedUrl(
      this.signer,
      new GetObjectCommand({
        Bucket: config.s3.bucket,
        Key: f.object_key,
        ResponseContentDisposition: `attachment; filename="${f.name.replace(/"/g, '')}"`,
      }),
      { expiresIn: 300 },
    );
    return { workspaceId: f.workspace_id as string, url };
  }

  workspaceOf(fileId: string) {
    return this.db.one<{ workspace_id: string }>(
      'SELECT workspace_id FROM files WHERE id = $1',
      [fileId],
    );
  }
}
