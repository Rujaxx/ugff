export type RouteHandler = (
  req: Request,
  routeContext?: { params?: Promise<Record<string, string>> },
) => Promise<Response>;
