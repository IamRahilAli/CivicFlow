// One Node.js function handles the existing Express API.
// Set the explicit mode before evaluating the server module.
process.env.CIVICFLOW_SERVERLESS = 'true'
const { default: app } = await import('../server/index.js')

export default function handler(req, res) {
  // A rewrite can expose either the original URL or the destination URL.
  const url = new URL(req.url, 'http://localhost')
  if (!url.pathname.startsWith('/api/v1/')) {
    const route = url.searchParams.get('civicflowRoute')
    if (!route || !/^[A-Za-z0-9_/-]+$/.test(route)) {
      res.statusCode = 404
      res.setHeader('Content-Type', 'application/json')
      res.setHeader('Cache-Control', 'no-store')
      return res.end(JSON.stringify({error:{code:'NOT_FOUND',message:'Route not found.'}}))
    }
    url.pathname = '/api/v1/' + route
  }
  url.searchParams.delete('civicflowRoute')
  req.url = url.pathname + url.search
  return app(req,res)
}
