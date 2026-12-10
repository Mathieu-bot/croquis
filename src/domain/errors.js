// An error whose message the user reads: it carries a dictionary key (ui/locales), translated when shown.
export class UserError extends Error {
  constructor(key, params = {}) {
    super(key);
    this.name = "UserError";
    this.key = key;
    this.params = params;
  }
}
