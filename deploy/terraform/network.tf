module "vpc" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 6.0"

  name               = "ts-${var.env}"
  cidr               = "10.91.0.0/16"
  azs                = ["${var.region}a", "${var.region}b", "${var.region}c"]
  public_subnets     = ["10.91.0.0/24", "10.91.1.0/24", "10.91.2.0/24"]
  private_subnets    = ["10.91.10.0/24", "10.91.11.0/24", "10.91.12.0/24"]
  database_subnets   = ["10.91.20.0/24", "10.91.21.0/24", "10.91.22.0/24"]
  enable_nat_gateway = true
  # Outbound: Ollama model pulls and the Anthropic API.
  one_nat_gateway_per_az = var.env == "prod"
  single_nat_gateway     = var.env != "prod"
}

resource "aws_security_group" "alb" {
  name        = "ts-alb-${var.env}"
  description = "Public HTTPS"
  vpc_id      = module.vpc.vpc_id
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [module.vpc.vpc_cidr_block]
  }
}

resource "aws_security_group" "api" {
  name        = "ts-api-${var.env}"
  description = "API and AI service: API from the load balancer, AI service from the API"
  vpc_id      = module.vpc.vpc_id
  ingress {
    from_port       = 3100
    to_port         = 3100
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
  ingress {
    description = "API to the AI service"
    from_port   = 8031
    to_port     = 8031
    protocol    = "tcp"
    self        = true
  }
  egress {
    description = "database, Redis, S3, Anthropic API"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "data" {
  name        = "ts-data-${var.env}"
  description = "Postgres and Redis, API only"
  vpc_id      = module.vpc.vpc_id
  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.api.id]
  }
  ingress {
    from_port       = 6379
    to_port         = 6379
    protocol        = "tcp"
    security_groups = [aws_security_group.api.id]
  }
}
