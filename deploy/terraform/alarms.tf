resource "aws_sns_topic" "alarms" {
  name = "ts-alarms-${var.env}"
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

resource "aws_cloudwatch_metric_alarm" "api_5xx" {
  alarm_name          = "ts-5xx-${var.env}"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HTTPCode_Target_5XX_Count"
  dimensions          = { LoadBalancer = aws_lb.main.arn_suffix }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 25
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
}

resource "aws_cloudwatch_metric_alarm" "redis_cpu" {
  alarm_name          = "ts-redis-cpu-${var.env}"
  namespace           = "AWS/ElastiCache"
  metric_name         = "EngineCPUUtilization"
  dimensions          = { ReplicationGroupId = aws_elasticache_replication_group.redis.id }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 2
  threshold           = 70 # every message passes through Redis pub/sub
  comparison_operator = "GreaterThanThreshold"
  alarm_actions       = [aws_sns_topic.alarms.arn]
}

# Embedding jobs that gave up after 5 attempts (logged by the worker); search then misses them.
resource "aws_cloudwatch_log_metric_filter" "embed_failed" {
  name           = "ts-embed-failed"
  log_group_name = aws_cloudwatch_log_group.app.name
  pattern        = "\"embed\" \"failed\""
  metric_transformation {
    name      = "EmbedFailed"
    namespace = "Teamspace"
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "embed_failed" {
  alarm_name          = "ts-embed-failed-${var.env}"
  namespace           = "Teamspace"
  metric_name         = "EmbedFailed"
  statistic           = "Sum"
  period              = 900
  evaluation_periods  = 1
  threshold           = 10
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
}
