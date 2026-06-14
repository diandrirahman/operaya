export function GET() {
  return Response.json({
    status: "ok",
    service: "operaya-web",
    timestamp: new Date().toISOString()
  });
}
