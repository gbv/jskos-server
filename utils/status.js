import info from "../package.json" with { type: "json" }

const readmeUrl = "https://github.com/gbv/jskos-server"

const tagDescriptions = {
  Service: "Status, API description and access rights of the service",
  "Concept Schemes": "Knowledge organization systems such as classifications, thesauri and authority files, with their concepts",
  Concepts: "Entries of concept schemes, such as classes or subject headings, and their hierarchy",
  Mappings: "Links between concepts of two concept schemes",
  Concordances: "Sets of mappings between two concept schemes",
  Annotations: "Reviews, comments and similar documents linked to resources",
  Registries: "Collections of concept schemes, mappings, concordances and other registries",
  General: "Look up objects of any type by URI and validate JSKOS data",
}

const parameters = {
  id: {
    name: "id",
    in: "path",
    required: true,
    description: "Identifier of the item",
    schema: { type: "string" },
  },
  limit: {
    name: "limit",
    in: "query",
    description: "Maximum number of results",
    schema: { type: "integer", minimum: 0, default: 100 },
  },
  offset: {
    name: "offset",
    in: "query",
    description: "Number of results to skip",
    schema: { type: "integer", minimum: 0, default: 0 },
  },
  properties: {
    name: "properties",
    in: "query",
    description: `Comma-separated list of properties to add, or to remove when prefixed with \`-\` (see [requests](${readmeUrl}#requests))`,
    schema: { type: "string" },
    example: "*,-narrower",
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

/**
 * Returns an OpenAPI Parameter Object of a query parameter.
 *
 * @param {string} name name of the parameter
 * @param {string} description description of the parameter
 * @param {Object} [options] additional fields of the Parameter Object, e.g. `required` or `example`
 * @param {Object} [options.schema] schema of the parameter, a string by default
 * @returns {Object} OpenAPI Parameter Object
 */
export function queryParameter(name, description, { schema = { type: "string" }, ...options } = {}) {
  return { name, in: "query", description, schema, ...options }
}

/**
 * Returns the OpenAPI Parameter Object of the `download` query parameter.
 *
 * @param {Array<string>} formats supported download formats
 * @returns {Object} OpenAPI Parameter Object
 */
export function downloadParameter(formats) {
  return queryParameter(
    "download",
    "Return the whole result as download in this format, ignoring `limit` and `offset`",
    { schema: { type: "string", enum: formats } },
  )
}

/**
 * Derives a unique operationId from HTTP method and path, e.g. `getMappingsById`.
 *
 * @param {string} method HTTP method in lowercase
 * @param {string} path OpenAPI path
 * @returns {string} operationId
 */
function toOperationId(method, path) {
  const capitalize = word => word[0].toUpperCase() + word.slice(1)
  const words = path.split(/[^A-Za-z0-9{}]+/).filter(Boolean).map(word =>
    word.startsWith("{") ? `By${capitalize(word.slice(1, -1))}` : capitalize(word),
  )
  return method + words.join("")
}

/**
 * Returns the README anchor of an endpoint, following GitHub's heading anchors.
 *
 * @param {string} method HTTP method in lowercase
 * @param {string} path OpenAPI path
 * @returns {string} anchor without leading `#`
 */
function readmeAnchor(method, path) {
  const readmePath = path.replace("{id}", ":_id").toLowerCase().replaceAll(/[^a-z0-9_-]/g, "")
  return `${method}-${readmePath}`
}

export class OpenAPI {
  constructor(config) {
    this.baseUrl = config.baseUrl
    this.description = {
      openapi: "3.2.0",
      info: {
        title: "JSKOS API",
        version: info.apiVersion,
        description: `API of [jskos-server](${readmeUrl}) to access and manage knowledge organization systems in [JSKOS format](https://gbv.github.io/jskos/).`,
        license: { name: "MIT", identifier: "MIT" },
      },
      servers: [{
        name: config.title,
        url: config.baseUrl.replace(/\/$/, ""),
        "x-version": info.version,
      }],
      tags: [],
      paths: {},
      components: { parameters, schemas, responses },
      externalDocs: {
        description: "full documentation",
        url: `${readmeUrl}#readme`,
      },
    }

    if (config.auth) {
      let description = `JSON Web Token issued by [login-server](https://github.com/gbv/login-server), signed with ${config.auth.algorithm}.`
      if (config.auth.server) {
        description += ` Recommended instance: ${config.auth.server}`
      }
      this.description.components.securitySchemes = {
        bearerJWT: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description,
        },
      }
    }
  }

  /**
   * Translates the `auth` flag of an operation into OpenAPI security requirements.
   *
   * @param {boolean|string} auth `true` if authentication is required, `"optional"` if it is optional
   * @returns {Array<Object>|undefined} security requirements, or undefined if authentication is required but not configured
   */
  securityRequirements(auth) {
    const hasAuth = Boolean(this.description.components.securitySchemes)
    if (!auth || (auth === "optional" && !hasAuth)) {
      return []
    }
    if (!hasAuth) {
      return undefined
    }
    return auth === "optional" ? [{}, { bearerJWT: [] }] : [{ bearerJWT: [] }]
  }

  addPath(path, item, tag) {
    if (!(tag in tagDescriptions)) {
      throw new Error(`Unknown OpenAPI tag: ${tag}`)
    }
    path = path.replace(/(.)\/$/, "$1")

    for (let [method, operation] of Object.entries(item)) {
      const { auth, ...rest } = operation
      item[method] = {
        tags: [tag],
        operationId: toOperationId(method, path),
        ...rest,
        responses: rest.responses ?? defaultResponses(method),
        security: this.securityRequirements(auth),
        externalDocs: operation.deprecated
          ? { description: "deprecation notice", url: `${readmeUrl}/releases/tag/v2.0.0` }
          : { description: "documentation", url: `${readmeUrl}#${readmeAnchor(method, path)}` },
      }
    }
    if (path.includes("{id}")) {
      item.parameters = parameterRefs("id")
    }

    this.description.paths[path] = item
    if (!this.description.tags.some(({ name }) => name === tag)) {
      this.description.tags.push({ name: tag, description: tagDescriptions[tag] })
    }
  }

  getEndpoint(path, operation) {
    this.addPath(path, { get: operation }, "Service")
  }

  enableRoutes(basePath, paths, tag) {
    for (let [path,item] of Object.entries(paths)) {
      this.addPath(basePath + path, item, tag)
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
