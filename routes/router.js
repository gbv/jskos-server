import express from "express"
import { Authenticator } from "./authenticator.js"
import { MalformedRequestError } from "../errors/index.js"

/**
 * Wraps an Express Router with documentation and authenticator middleware.
 */
export class Router {

  constructor(config) {
    this.router = express.Router()
    this.authenticator = new Authenticator(config)
    this.spec = {} // OpenAPI Paths Object
  }

  /**
   * Returns middleware to authenticate.
   *
   * @param {boolean} required Whether authentication is required or not
   */
  authenticate(required) {
    return this.authenticator.authenticate(required)
  }

  /**
   * Registers an endpoint operation.
   *
   * @param {string} method HTTP method in lowercase
   * @param {string} path Express path of the endpoint
   * @param {Object} operation operation `summary`, `parameters` and `auth` flag
   * @param {function*} [callback] callback functions (`(req, res) => ...`) to process requests
   */
  endpoint(method, path, operation, ...callback) {
    this.about(method, path, operation)

    // add middleware to check for required query parameters
    const required = (operation.parameters || []).filter(p => p.required).map(p => p.name)
    if (required.length) {
      callback.unshift(
        (req, res, next) => {
          for (let name of required) {
            if (!(name in (req.query || {}))) {
              throw new MalformedRequestError(`Missing or empty query parameter: ${name}`)
            }
          }
          next()
        },
      )
    }

    this.router[method](path, ...callback)
  }

  /**
   * Adds documentation of an endpoint operation.
   *
   * @param {string} method HTTP method in lowercase
   * @param {string} path Express path of the endpoint
   * @param {Object} operation operation `summary`, `parameters` and `auth` flag
   * @param {Object} [additions] fields to add to the operation, with `parameters` appended to existing ones
   */
  about(method, path, operation, { parameters = [], ...additions } = {}) {
    path = path.replace(":_id","{id}")
    operation = { ...operation, ...additions }
    if (parameters.length) {
      operation.parameters = [...operation.parameters ?? [], ...parameters]
    }
    ;(this.spec[path] ??= {})[method] = operation
  }
}
