resource "aws_db_instance" "main" {
  identifier                   = "ts-${var.env}"
  engine                       = "postgres"
  engine_version               = "17"
  instance_class               = "db.r7g.large"
  allocated_storage            = 100
  max_allocated_storage        = 1000
  db_name                      = "teamspace"
  username                     = "teamspace"
  manage_master_user_password  = true
  db_subnet_group_name         = module.vpc.database_subnet_group_name
  vpc_security_group_ids       = [aws_security_group.data.id]
  multi_az                     = var.env == "prod"
  storage_encrypted            = true
  backup_retention_period      = 14
  deletion_protection          = var.env == "prod"
  skip_final_snapshot          = var.env != "prod"
  performance_insights_enabled = true
  # pgvector is available on RDS PostgreSQL 17; the API runs CREATE EXTENSION vector at start.
}

resource "aws_elasticache_subnet_group" "redis" {
  name       = "ts-${var.env}"
  subnet_ids = module.vpc.database_subnets
}

# Socket.IO adapter pub/sub, presence, BullMQ. Cluster mode off: the adapter publishes on plain
# channels, which cluster mode would shard away from the subscribers.
resource "aws_elasticache_replication_group" "redis" {
  replication_group_id       = "ts-${var.env}"
  description                = "Socket.IO fan-out, presence, embedding queue"
  engine                     = "valkey"
  engine_version             = "8.1"
  node_type                  = "cache.r7g.large"
  num_cache_clusters         = 2
  automatic_failover_enabled = true
  transit_encryption_enabled = true
  at_rest_encryption_enabled = true
  subnet_group_name          = aws_elasticache_subnet_group.redis.name
  security_group_ids         = [aws_security_group.data.id]
}

resource "aws_s3_bucket" "files" {
  bucket_prefix = "ts-files-${var.env}-"
}

resource "aws_s3_bucket_public_access_block" "files" {
  bucket                  = aws_s3_bucket.files.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "files" {
  bucket = aws_s3_bucket.files.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

# Browsers upload with presigned PUTs from the app's origin only.
resource "aws_s3_bucket_cors_configuration" "files" {
  bucket = aws_s3_bucket.files.id
  cors_rule {
    allowed_methods = ["PUT", "GET"]
    allowed_origins = ["https://${var.web_domain}"]
    allowed_headers = ["content-type"]
    max_age_seconds = 3600
  }
}

# Uploads that were presigned but never completed are removed after a day.
resource "aws_s3_bucket_lifecycle_configuration" "files" {
  bucket = aws_s3_bucket.files.id
  rule {
    id     = "abort-multipart"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload { days_after_initiation = 1 }
  }
}

# DATABASE_URL, JWT_SECRET and ANTHROPIC_API_KEY are set outside Terraform.
resource "aws_secretsmanager_secret" "app" {
  name = "ts/${var.env}/app"
}
