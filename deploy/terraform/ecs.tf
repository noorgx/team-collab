resource "aws_ecs_cluster" "main" {
  name = "ts-${var.env}"
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

resource "aws_cloudwatch_log_group" "app" {
  name              = "/ts/${var.env}"
  retention_in_days = 30
}

resource "aws_service_discovery_private_dns_namespace" "internal" {
  name = "teamspace.internal"
  vpc  = module.vpc.vpc_id
}

resource "aws_service_discovery_service" "ai" {
  name = "ai"
  dns_config {
    namespace_id = aws_service_discovery_private_dns_namespace.internal.id
    dns_records {
      ttl  = 10
      type = "A"
    }
  }
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "execution" {
  name               = "ts-exec-${var.env}"
  assume_role_policy = data.aws_iam_policy_document.assume.json
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "secrets" {
  role = aws_iam_role.execution.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = [aws_secretsmanager_secret.app.arn] }]
  })
}

# The API signs S3 URLs with its task role: no S3 keys anywhere.
resource "aws_iam_role" "api" {
  name               = "ts-api-${var.env}"
  assume_role_policy = data.aws_iam_policy_document.assume.json
}

resource "aws_iam_role_policy" "api_s3" {
  role = aws_iam_role.api.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:PutObject", "s3:GetObject"], Resource = ["${aws_s3_bucket.files.arn}/*"] },
      { Effect = "Allow", Action = ["s3:ListBucket"], Resource = [aws_s3_bucket.files.arn] },
    ]
  })
}

resource "aws_iam_role" "ai" {
  name               = "ts-ai-${var.env}"
  assume_role_policy = data.aws_iam_policy_document.assume.json
}

locals {
  log = {
    logDriver = "awslogs"
    options   = { awslogs-group = aws_cloudwatch_log_group.app.name, awslogs-region = var.region, awslogs-stream-prefix = "ts" }
  }
  redis_url = "rediss://${aws_elasticache_replication_group.redis.primary_endpoint_address}:6379"
  secret    = { for n in ["DATABASE_URL", "JWT_SECRET", "ANTHROPIC_API_KEY"] : n => { name = n, valueFrom = "${aws_secretsmanager_secret.app.arn}:${n}::" } }
  services = {
    api = {
      image = var.api_image, cpu = 1024, memory = 2048, min = 2, max = 20, port = 3100, role = aws_iam_role.api.arn, command = null
      env = [
        { name = "REDIS_URL", value = local.redis_url },
        { name = "AI_URL", value = "http://ai.teamspace.internal:8031" },
        { name = "S3_ENDPOINT", value = "https://s3.${var.region}.amazonaws.com" },
        { name = "S3_PUBLIC_ENDPOINT", value = "https://s3.${var.region}.amazonaws.com" },
        { name = "S3_BUCKET", value = aws_s3_bucket.files.bucket },
      ]
      secrets = [local.secret["DATABASE_URL"], local.secret["JWT_SECRET"]]
    }
    # Embeddings on CPU (qwen3-embedding 0.6B through the Ollama sidecar); summaries by Claude.
    ai = {
      image   = var.ai_image, cpu = 4096, memory = 8192, min = 1, max = 4, port = 8031, role = aws_iam_role.ai.arn, command = null
      env     = [{ name = "PROVIDERS", value = "cloud" }, { name = "OLLAMA_URL", value = "http://localhost:11434" }, { name = "REDIS_URL", value = local.redis_url }]
      secrets = [local.secret["DATABASE_URL"], local.secret["ANTHROPIC_API_KEY"]]
    }
    ai-worker = {
      image   = var.ai_image, cpu = 4096, memory = 8192, min = 1, max = 6, port = null, role = aws_iam_role.ai.arn, command = ["python", "-m", "teamspace_ai.worker"]
      env     = [{ name = "OLLAMA_URL", value = "http://localhost:11434" }, { name = "REDIS_URL", value = local.redis_url }]
      secrets = [local.secret["DATABASE_URL"]]
    }
  }
}

resource "aws_ecs_task_definition" "svc" {
  for_each                 = local.services
  family                   = "ts-${each.key}-${var.env}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = each.value.cpu
  memory                   = each.value.memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = each.value.role
  runtime_platform {
    cpu_architecture        = "ARM64"
    operating_system_family = "LINUX"
  }
  container_definitions = jsonencode(concat(
    [{
      name             = each.key
      image            = each.value.image
      command          = each.value.command
      portMappings     = each.value.port == null ? [] : [{ containerPort = each.value.port }]
      environment      = each.value.env
      secrets          = each.value.secrets
      logConfiguration = local.log
      stopTimeout      = 60 # sockets get time to move to other tasks during a deploy
    }],
    each.key == "api" ? [] : [{
      name             = "ollama"
      image            = "ollama/ollama:latest"
      essential        = true
      logConfiguration = local.log
    }]
  ))
}

resource "aws_ecs_service" "svc" {
  for_each        = local.services
  name            = each.key
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.svc[each.key].arn
  desired_count   = each.value.min
  launch_type     = "FARGATE"
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    subnets         = module.vpc.private_subnets
    security_groups = [aws_security_group.api.id]
  }
  dynamic "load_balancer" {
    for_each = each.key == "api" ? [1] : []
    content {
      target_group_arn = aws_lb_target_group.api.arn
      container_name   = "api"
      container_port   = 3100
    }
  }
  dynamic "service_registries" {
    for_each = each.key == "ai" ? [1] : []
    content { registry_arn = aws_service_discovery_service.ai.arn }
  }
  lifecycle {
    ignore_changes = [desired_count]
  }
}

resource "aws_appautoscaling_target" "svc" {
  for_each           = local.services
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.main.name}/${aws_ecs_service.svc[each.key].name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = each.value.min
  max_capacity       = each.value.max
}

resource "aws_appautoscaling_policy" "cpu" {
  for_each           = local.services
  name               = "${each.key}-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.svc[each.key].service_namespace
  resource_id        = aws_appautoscaling_target.svc[each.key].resource_id
  scalable_dimension = aws_appautoscaling_target.svc[each.key].scalable_dimension
  target_tracking_scaling_policy_configuration {
    target_value = 60
    predefined_metric_specification { predefined_metric_type = "ECSServiceAverageCPUUtilization" }
  }
}
