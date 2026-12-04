import info from "../package.json" with { type: "json" }

const readmeUrl = "https://github.com/gbv/jskos-server"

const parameters = {
  id: {
    name: "id",
    in: "path",
    required: true,
    description: "Identifier of the item",
    schema: { type: "string" },
  },
}

const schemas = {
  Error: {
    type: "object",
    required: ["error", "status", "message"],
    properties: {
      error: { type: "string", description: "Name of the error, e.g. `EntityNotFoundError`" },
      status: { type: "integer", description: "HTTP status code" },
      message: { type: "string", description: "Human-readable error message" },
      position: { description: "Position of the error in the request body, if known" },
    },
  },
}

const responses = {
  Error: {
    description: `Error (see [errors](${readmeUrl}#errors))`,
    content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
  },
}

const successResponses = {
  get: { 200: { description: "Success" } },
  post: { 200: { description: "Success" }, 201: { description: "Created" } },
  put: { 200: { description: "Success" } },
  patch: { 200: { description: "Success" } },
  delete: { 204: { description: "Deleted" } },
}

/**
 * Returns default responses of an operation, based on its HTTP method.
 *
 * @param {string} method HTTP method in lowercase
 * @returns {Object} OpenAPI Responses Object
 * @throws {Error} if the HTTP method is not supported
 */
function defaultResponses(method) {
  if (!(method in successResponses)) {
    throw new Error(`No default OpenAPI responses for method: ${method}`)
  }
  return {
    ...structuredClone(successResponses[method]),
    default: { $ref: "#/components/responses/Error" },
  }
}

/**
 * Returns references to shared parameters of the OpenAPI Description.
 *
 * @param {...string} names names of parameters in `components.parameters`
 * @returns {Array<Object>} OpenAPI Reference Objects
 */
export function parameterRefs(...names) {
  return names.map(name => {
    if (!(name in parameters)) {
      throw new Error(`Unknown OpenAPI parameter: ${name}`)
    }
    return { $ref: `#/components/parameters/${name}` }
  })
}

export class OpenAPI {
  constructor(config) {
    this.baseUrl = config.baseUrl
    this.description = {
      openapi: "3.2.0",
      info: {
        title: "JSKOS API",
        version: info.apiVersion,
      },
      servers: [{
        name: config.title,
        url: config.baseUrl.replace(/\/$/, ""),
        "x-version": info.version,
      }],
      paths: {},
      components: { parameters, schemas, responses },
      externalDocs: {
        description: "full documentation",
        url: `${readmeUrl}#readme`,
      },
    }

    if (config.auth) {
      this.description.components.securitySchemes = {
        bearerJWT: {
          // TODO: algorithm, key, server
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
        },
      }
    }
  }

  addPath(path, item) {
    path = path.replace(/(.)\/$/, "$1")
    this.description.paths[path] = item
    for (let method in item) {
      item[method].responses ??= defaultResponses(method)
      const readmePath = path.replaceAll("{",":_").replaceAll(/[^a-z_]/g,"")
      item[method].externalDocs = {
        description: "documentation",
        url: `${readmeUrl}#${method}-${readmePath}`,
      }
    }
    if (path.includes("{id}")) {
      item.parameters = parameterRefs("id")
    }
  }

  getEndpoint(path, operation) {
    this.addPath(path, { get: operation })
  }

  enableRoutes(basePath, paths) {
    for (let [path,item] of Object.entries(paths)) {
      this.addPath(basePath + path, item)
    }
  }
}

export function serverStatus(config, ok) {
  // eslint-disable-next-line no-unused-vars
  const { log, warn, error, verbosity, port, mongo, namespace, proxies, ips, ...publicConfig } = config
  config = structuredClone(publicConfig)

  // Remove `ips` property from all actions
  for (let type of ["schemes", "concepts", "mappings", "concordances", "annotations"]) {
    if (config[type]) {
      delete config[type].ips
      for (let action of ["read", "create", "update", "delete"]) {
        if (config[type][action]) {
          delete config[type][action].ips
        }
      }
    }
  }

  // Purge `key` from auth config if a symmetric algorithm is used
  if (["HS256", "HS384", "HS512"].includes(config.auth?.algorithm)) {
    config.auth.key = ""
  }

  const status = { config }

  // Set all available endpoints to `null` first
  for (let type of [
    "data",
    "schemes",
    "top",
    "voc-search",
    "voc-suggest",
    "voc-concepts",
    "concepts",
    "narrower",
    "ancestors",
    "search",
    "suggest",
    "mappings",
    "concordances",
    "annotations",
    "registries",
  ]) {
    status[type] = null
  }

  const { baseUrl } = config
  status.data = `${baseUrl}data`
  if (config.schemes) {
    status.schemes = `${baseUrl}voc`
    status.top = `${baseUrl}voc/top`
    status["voc-search"] = `${baseUrl}voc/search`
    status["voc-suggest"] = `${baseUrl}voc/suggest`
    status["voc-concepts"] = `${baseUrl}voc/concepts`
  }
  if (config.concepts) {
    status.concepts = `${baseUrl}concepts`
    status.narrower = `${baseUrl}concepts/narrower`
    status.ancestors = `${baseUrl}concepts/ancestors`
    status.search = `${baseUrl}concepts/search`
    status.suggest = `${baseUrl}concepts/suggest`
  }
  if (config.mappings) {
    status.mappings = `${baseUrl}mappings`
  }
  if (config.concordances) {
    status.concordances = `${baseUrl}concordances`
  }
  if (config.annotations) {
    status.annotations = `${baseUrl}annotations`
  }
  if (config.registries) {
    status.registries = `${baseUrl}registries`
  }
  status.types = null // not supported in jskos-server yet
  status.validate = `${baseUrl}validate`

  status.ok = ok ? 1 : 0

  return status
}
