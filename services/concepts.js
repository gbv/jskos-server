import jskos from "jskos-tools"
import { validate } from "jskos-validate"
import { bulkOperationForEntities, uniq } from "../utils/utils.js"
import { addKeywords } from "../utils/searchHelper.js"
import { SchemeService } from "../services/schemes.js"
import { MalformedBodyError, MalformedRequestError, EntityNotFoundError, InvalidBodyError, DatabaseAccessError } from "../errors/index.js"

import { AbstractService } from "./abstract.js"

/**
 * Converts a MongoDB "find" query to an aggregation pipeline.
 *
 * In most cases, this will simply be a single $match stage, but there's special handling for
 * $nearSquere queries on the field `location` that is converted into a $geoNear stage.
 *
 * @param {*} query
 * @returns array with aggregation pipeline
 */
export function queryToAggregation(query) {
  const pipeline = []
  // Transform location $nearSphere query into $geoNear aggregation stage
  const { location, ...queryData } = query
  if (location) {
    pipeline.push({
      $geoNear: {
        spherical: true,
        maxDistance: location.$nearSphere.$maxDistance,
        query: queryData,
        near: location.$nearSphere.$geometry,
        distanceField: "_distance",
      },
    })
  } else {
    pipeline.push({
      $match: query,
    })
  }
  return pipeline
}

export class ConceptService extends AbstractService {

  constructor(config, database) {
    super(config, database)
    this.model = database.model("concept")
    this.modelName = ["a concept", "concepts"]
    this.schemeService = new SchemeService(config, database)
  }

  retrieveItems(query, $skip, $limit, narrower = true) {
    const pipeline = queryToAggregation(query)
    if (narrower) {
      pipeline.push({
        $lookup: {
          from: this.model.collection.name,
          localField: "uri",
          foreignField: "broader.uri",
          as: "narrower",
        },
      })
      pipeline.push({
        $addFields: {
          narrower: {
            $reduce: {
              input: "$narrower",
              initialValue: [],
              in: [null],
            },
          },
        },
      })
    }
    if (typeof $skip === "number") {
      pipeline.push({ $skip })
    }
    if (typeof $limit === "number") {
      pipeline.push({ $limit })
    }
    return this.model.aggregate(pipeline)
  }

  /**
   * Return a Promise with an array of concept data.
   */
  async getTop(query) {
    let criteria
    if (query.uri) {
      let uris
      // Get scheme from database
      let scheme = await this.schemeService.getScheme(query.uri)
      if (scheme) {
        uris = [scheme.uri].concat(scheme.identifier || [])
      } else {
        uris = [query.uri]
      }
      criteria = { $or: uris.map(uri => ({ "topConceptOf.uri": uri })) }
    } else {
      // Search for all top concepts in all vocabularies
      criteria = { "topConceptOf.uri": { $type: 2 } }
    }
    const concepts = await this.retrieveItems(criteria, query.offset, query.limit)
    concepts.totalCount = await this._count(this.model, [{ $match: criteria }])
    return concepts
  }

  /**
   * Return a Promise with an array of concepts.
   */
  async queryItems(query) {
    const criteria = []
    const uris = query.uri ? query.uri.split("|") : []
    const notations = query.notation ? query.notation.split("|") : []
    if (uris.length || notations.length) {
      criteria.push({
        $or: [].concat(uris.map(uri => ({ uri })), notations.map(notation => ({ notation }))),
      })
    }
    if (query.voc) {
      let uris
      // Get scheme from database
      let scheme = await this.schemeService.getScheme(query.voc)
      if (scheme) {
        uris = [scheme.uri].concat(scheme.identifier || [])
      } else {
        uris = [query.voc]
      }
      criteria.push({ $or: uris.map(uri => ({ "inScheme.uri": uri })) })
    }

    const mongoQuery = criteria.length ? { $and: criteria } : {}

    if (query.near) {
      const [latitude, longitude] = query.near.split(",").map(parseFloat)
      // distance is given in km, but MongoDB uses meters
      const distance = (query.distance || 1) * 1000
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !(latitude >= -90 && latitude <= 90) || !(longitude >= -180 && longitude <= 180)) {
        throw new MalformedRequestError(`Parameter \`near\` (${query.near}) is malformed. The correct format is "latitude,longitude" with latitude between -90 and 90 and longitude between -180 and 180.`)
      }
      if (!distance) {
        throw new MalformedRequestError(`Parameter \`distance\` (${query.distance}) is malformed. Please give a number in km (default: 1).`)
      }
      mongoQuery.location = {
        $nearSphere: {
          $geometry: {
            type: "Point",
            coordinates: [longitude, latitude],
          },
          $maxDistance: distance,
        },
      }
    }

    // TODO: move into _queryItems
    if (query.download) {
      return this.retrieveItems(mongoQuery, null, null, false).cursor()
    } else {
      return this._queryItems(this.model, query, mongoQuery)
    }
  }

  /**
   * Return a Promise with an array of concept data.
   */
  async getNarrower(query) {
    if (!query.uri) {
      return []
    }
    return await this.retrieveItems({ broader: { $elemMatch: { uri: query.uri } } })
  }

  /**
   * Return a Promise with an array of concept data.
   */
  async getAncestors({ uri }, root = true) {
    if (!uri) {
      return []
    }
    // First retrieve the concept object from database
    const concept = await this.getItem(uri)
    if (!concept) {
      return []
    }
    if (concept.broader && concept.broader.length) {
      // Load next parent
      let parentUri = concept.broader[0].uri
      // Temporary fix for self-referencing broader
      parentUri = parentUri == uri ? (concept.broader[1] && concept.broader[1].uri) : parentUri
      if (!parentUri) {
        if (root) {
          return []
        } else {
          return [concept]
        }
      }
      const ancestors = await this.getAncestors({ uri: parentUri }, false)
      if (root) {
        return ancestors
      } else {
        return [concept].concat(ancestors)
      }
    } else if (!root) {
      return [concept]
    } else {
      return []
    }
  }

  /**
   * Return a Promise with an array of suggestions in JSKOS format.
   */
  async search(query) {
    let search = query.query || query.search || ""
    let results = await this.searchItems({ search, voc: query.voc })
    const { limit, offset } = this._getLimitAndOffset(query)
    const searchResults = results.slice(offset, offset + limit)
    searchResults.totalCount = results.length
    return searchResults
  }

  // Write endpoints start here

  async createItem({ bodyStream, bulk = false, setApi = false, bulkReplace = true, scheme }) {
    if (!bodyStream) {
      throw new MalformedBodyError()
    }

    let isMultiple = true
    bodyStream.on("isSingleObject", () => {
      isMultiple = false
    })

    let response, preparation

    if (bulk) {
      preparation = await new Promise((resolve) => {
        const preparation = {
          concepts: [],
          schemeUrisToAdjust: [],
          errors: [],
        }
        let current = []
        const saveObjects = async (objects) => {
          const { concepts, errors, schemeUrisToAdjust } = await this.prepareAndCheckConcepts(objects, { scheme })
          concepts.length && await this.model.bulkWrite(bulkOperationForEntities({ entities: concepts, replace: bulkReplace }))
          preparation.concepts = preparation.concepts.concat(concepts.map(c => ({ uri: c.uri })))
          preparation.errors = preparation.errors.concat(errors.map(c => ({ uri: c.uri })))
          preparation.schemeUrisToAdjust = uniq(preparation.schemeUrisToAdjust.concat(schemeUrisToAdjust))
        }
        const promises = []
        bodyStream.on("data", (concept) => {
          current.push(concept)
          if (current.length % 5000 == 0) {
            promises.push(saveObjects(current))
            current = []
          }
        })
        bodyStream.on("end", async () => {
          promises.push(saveObjects(current))
          await Promise.all(promises)
          preparation.errors.length && this.warn(`Warning on bulk import of concepts: ${preparation.errors.length} concepts were not imported due to validation errors.`)
          resolve(preparation)
        })
      })
      response = preparation.concepts
    } else {
      // Fully assemble body for non-bulk operations
      let { items } = await this._readBodyStream(bodyStream)
      // Prepare
      preparation = await this.prepareAndCheckConcepts(items, { scheme })
      items = preparation.concepts
      if (preparation.errors.length) {
        throw preparation.errors[0]
      }
      // Insert concepts
      response = await this.model.insertMany(items, { lean: true })
    }

    preparation.setApi = setApi
    await this.postAdjustmentsForItems(preparation)

    return isMultiple ? response : response[0]
  }

  async updateItem({ body, existing }) {
    let concept = await this.prepareAndCheckItemForAction(body, "update")

    // Prepare
    const preparation = await this.prepareAndCheckConcepts([concept])

    // Throw error if necessary
    if (preparation.errors.length) {
      throw preparation.errors[0]
    }
    concept = preparation.concepts[0]

    // Override _id, uri, and created properties
    concept._id = existing._id
    concept.uri = existing.uri
    concept.created = existing.created

    // Write concept to database
    await this._replaceItem(existing._id, concept)

    // ? Can we return the request without waiting for this step?
    await this.postAdjustmentsForItems(preparation)

    return concept
  }

  async deleteItem({ uri, existing, setApi = false }) {
    if (!uri) {
      throw new MalformedRequestError()
    }

    super.deleteItem({ existing })

    await this.postAdjustmentsForItems({
      // Adjust scheme in case it was its last concept
      schemeUrisToAdjust: [existing?.inScheme?.[0]?.uri],
      conceptUrisWithNarrower: [],
      setApi,
    })
  }

  async deleteConceptsFromScheme({ uri, scheme, setApi = false }) {
    if (!uri && !scheme) {
      throw new MalformedRequestError()
    }
    if (uri && !scheme) {
      scheme = await this.schemeService.getScheme(uri)
    }
    if (!scheme) {
      throw new EntityNotFoundError(`Could not find scheme with URI ${uri} to delete concepts from.`)
    }

    const result = await this.model.deleteMany({ "inScheme.uri": { $in: [scheme.uri].concat(scheme.identifier || []) } })
    if (!result) {
      throw new DatabaseAccessError()
    }
    if (!result.deletedCount) {
      throw new EntityNotFoundError("No concepts found to delete.")
    }
    await this.postAdjustmentsForItems({
      schemeUrisToAdjust: [uri],
      conceptUrisWithNarrower: [],
      setApi,
    })
  }

  /**
   * Prepares and checks a list of concepts before inserting/updating (see `prepareAndCheckConcept`).
   *
   * @param {Object} allConcept concept objects
   * @returns {Object} preparation object with properties `concepts`, `errors`, `schemeUrisToAdjust`, and `conceptUrisWithNarrower`; needs to be provided to `postAdjustmentsForItems`
   */
  async prepareAndCheckConcepts(allConcepts, { scheme } = {}) {
    const getSchemeUri = c => c?.inScheme?.[0]?.uri || c?.topConceptOf?.[0]?.uri
    const schemeUrisToAdjust = []
    const concepts = []
    const errors = []
    // Set inScheme for concepts when `scheme` option is given
    if (scheme) {
      allConcepts.forEach(concept => {
        if (!getSchemeUri(concept)) {
          concept.inScheme = [{ uri: scheme }]
        }
      })
    }
    // Load all schemes for concepts
    const schemes = await this.schemeService.queryItems({
      uri: allConcepts.map(c => getSchemeUri(c)).filter(Boolean).join("|"),
    })
    for (let concept of allConcepts) {
      try {
        await this.prepareAndCheckConcept(concept, schemes)
        let scheme = concept?.inScheme?.[0]?.uri
        if (scheme && !schemeUrisToAdjust.includes(scheme)) {
          schemeUrisToAdjust.push(scheme)
        }
        concepts.push(concept)
      } catch (error) {
        errors.push(error)
      }
    }
    return {
      concepts,
      errors,
      schemeUrisToAdjust,
    }
  }

  /**
   * Prepares and checks a concept before inserting/updating:
   * - copies `topConceptOf` to `inScheme` if necessary
   * - validates object, throws error if it doesn't
   * - makes sure that it has a valid scheme, throws error if it doesn't
   * - adjust scheme URI if necessary
   * - adds certain keyword properties necessary for text indexes
   *
   * @param {Object} concept concept object
   * @param {[Object]} schemes array of schemes
   */
  async prepareAndCheckConcept(concept, schemes) {
    concept._id = concept.uri
    // Add "inScheme" for all top concepts
    if (!concept.inScheme && concept.topConceptOf) {
      concept.inScheme = concept.topConceptOf
    }
    // Remove `narrower` and `ancestors` properties => we're only using `broader` to build the concept hierarchy
    delete concept.narrower
    delete concept.ancestors
    // Validate concept
    if (!validate.concept(concept) || !concept.uri) {
      throw new InvalidBodyError()
    }
    // Check concept scheme
    const inScheme = concept.inScheme?.[0]
    // Load scheme from database if necessary
    if (!schemes || !schemes.length) {
      schemes = await this.schemeService.queryItems({ uri: inScheme.uri })
    }
    const scheme = schemes.find(s => jskos.compare(s, inScheme))
    if (!scheme) {
      // Either no scheme at all or not found in database
      let message = "Error when adding concept to database: "
      if (inScheme) {
        message += `Concept scheme with URI ${inScheme.uri} is not supported.`
      } else {
        message += "Concept has no concept scheme."
      }
      throw new MalformedRequestError(message)
    }
    // Adjust URIs of schemes
    concept.inScheme[0].uri = scheme.uri
    if (concept.topConceptOf && concept.topConceptOf.length) {
      concept.topConceptOf[0].uri = scheme.uri
    }
    // Add index keywords
    addKeywords(concept)
  }

  async postAdjustmentsForItems(preparation) {
    // runs `postAdjustmentsForItems` for relevant schemes in `preparation.schemeUrisToAdjust`
    // adds `narrower: [null]` for concepts in `preparation.conceptUrisWithNarrower`
    await this.schemeService.postAdjustmentsForItems(preparation.schemeUrisToAdjust.map(uri => ({ uri })), { setApi: preparation.setApi })
  }

  async createIndexes() {
    await this._createIndexes([
      [{ "broader.uri": 1 }, {}],
      [{ "topConceptOf.uri": 1 }, {}],
      [{ "inScheme.uri": 1 }, {}],
      [{ uri: 1 }, {}],
      [{ notation: 1 }, {}],
      [{ identifier: 1 }, {}],
      [{ _keywordsLabels: 1 }, {}],
      [{ location: "2dsphere" }, {}],
      [
        {
          _keywordsNotation: "text",
          _keywordsLabels: "text",
          _keywordsOther: "text",
        },
        {
          name: "text",
          default_language: "german",
          weights: {
            _keywordsNotation: 10,
            _keywordsLabels: 6,
            _keywordsOther: 3,
          },
        },
      ]])
  }
}
