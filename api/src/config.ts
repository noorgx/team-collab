/** Runtime settings from the environment, with local defaults (compose.yaml). */
export const config = {
  port: Number(process.env.PORT ?? 3100),
  instance: process.env.INSTANCE ?? 'api-local',
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgres://teamspace:teamspace@127.0.0.1:54530/teamspace',
  redisUrl: process.env.REDIS_URL ?? 'redis://127.0.0.1:63840',
  jwtSecret: process.env.JWT_SECRET ?? 'local-dev-only-jwt-secret-change-me',
  aiUrl: process.env.AI_URL ?? 'http://127.0.0.1:8031',
  s3: {
    endpoint: process.env.S3_ENDPOINT ?? 'http://127.0.0.1:9310',
    publicEndpoint: process.env.S3_PUBLIC_ENDPOINT ?? 'http://127.0.0.1:9310',
    bucket: process.env.S3_BUCKET ?? 'teamspace-files',
    region: process.env.AWS_REGION ?? 'us-east-1',
    accessKey: process.env.S3_ACCESS_KEY ?? 'teamspace',
    secretKey: process.env.S3_SECRET_KEY ?? 'teamspace-local-only',
  },
};
