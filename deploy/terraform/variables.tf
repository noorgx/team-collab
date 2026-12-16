variable "region" {
  type    = string
  default = "eu-west-1"
}
variable "env" {
  type    = string
  default = "prod"
}
variable "api_image" {
  type = string
}
variable "ai_image" {
  type = string
}
variable "certificate_arn" {
  description = "ACM certificate for api.<domain> on the load balancer"
  type        = string
}
variable "web_certificate_arn" {
  description = "ACM certificate in us-east-1 for app.<domain> on CloudFront"
  type        = string
}
variable "web_domain" {
  type = string
}
variable "alarm_email" {
  type = string
}
