import { AnnotationService } from "./annotations.js"
import { ConceptService } from "./concepts.js"
import { ConcordanceService } from "./concordances.js"
import { MappingService } from "./mappings.js"
import { SchemeService } from "./schemes.js"
import { RegistryService } from "./registries.js"
import { DataService } from "./data.js"
import { ValidateService } from "./validate.js"
import { Database } from "../src/database.js"

// TODO: make a class
function createServices(config) {
  const database = new Database(config)

  const services = {
    scheme: new SchemeService(config, database),
    concept: new ConceptService(config, database),
    concordance:  new ConcordanceService(config, database),
    mapping: new MappingService(config, database),
    annotation: new AnnotationService(config, database),
    registry: new RegistryService(config, database),
    data: new DataService(config, database),
    validate: new ValidateService(config, database),
    typeNames: ["scheme", "concept", "concordance", "mapping", "annotation", "registry"],
    database,
    connected() {
      return this.database.connection.readyState === 1
    },
  }

  // TODO: remove this
  for (let type of services.typeNames) {
    const plural = type === "registry" ? "registries" : `${type}s`

    Object.defineProperty(services, plural, {
      get: () => services[type],
    })
  }

  return services
}

export { createServices }
