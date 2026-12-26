// The plugin swaps process-wide transport state, and these tests drive it
// against fake local servers. Proxy variables inherited from the developer
// shell (HTTP_PROXY and friends) would route those fetches through a real
// proxy instead — answering 502 where the test expects a refusal — so
// clear them before any test file loads.
//
// Deleting the variables is not enough on Node >= 24: with
// NODE_USE_ENV_PROXY=1 fetch falls back to a built-in env-proxy agent
// snapshotted at process start, which keeps honouring the original
// HTTP_PROXY. NO_PROXY='*' is evaluated per request, so it reliably
// sends every test fetch direct.
for (const name of [
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY',
  'http_proxy', 'https_proxy', 'all_proxy',
]) {
  delete process.env[name]
}
process.env.NO_PROXY = '*'
process.env.no_proxy = '*'
