-- Idempotent synthetic cohort seed data for PostgreSQL (no real secrets or PII)

INSERT INTO tenants (id, name, slug, plan, monthly_token_quota, monthly_spend_cap_usd, rate_limit_rpm)
VALUES
  ('ten_acme', 'Acme Cloud Corp', 'acme-cloud', 'growth', 5000000, 650.00, 240),
  ('ten_meridian', 'Meridian Analytics', 'meridian-analytics', 'enterprise', 25000000, 3500.00, 1000)
ON CONFLICT (id) DO NOTHING;

INSERT INTO model_providers (id, name, adapter, models, base_url, timeout_ms, max_retries, backoff_ms, cost_per_1k_input_usd, cost_per_1k_output_usd, priority)
VALUES
  ('prv_sandbox', 'AgentSphere Sandbox Engine', 'sandbox-deterministic', '["as-sandbox-v2","as-sandbox-json-v2"]'::jsonb, 'http://gateway-py:8000/v1/sandbox', 8000, 2, 80, 0.000200, 0.000600, 1),
  ('prv_gemini', 'Gemini Model Gateway', 'gemini', '["gemini-2.5-flash","gemini-2.5-pro"]'::jsonb, 'https://generativelanguage.googleapis.com', 12000, 2, 120, 0.000350, 0.001050, 2),
  ('prv_openai_mock', 'Secondary Mock Adapter', 'openai-compat-mock', '["compat-gpt-mock-4o-mini","compat-gpt-mock-4o"]'::jsonb, 'http://gateway-py:8000/v1/mock-compat', 6000, 1, 60, 0.000450, 0.001200, 3)
ON CONFLICT (id) DO NOTHING;
