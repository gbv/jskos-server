export class Service {
  constructor(config, database) {
    this.log = config.log
    this.warn = config.warn
    this.error = config.error
    this.database = database
  }
}
