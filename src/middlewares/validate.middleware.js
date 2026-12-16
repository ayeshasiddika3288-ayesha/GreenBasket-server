/**
 * Validates and strips req.body against a Zod schema to prevent mass assignment.
 */
export const validateBody = (schema) => (req, _res, next) => {
  req.validatedBody = schema.parse(req.body ?? {});
  return next();
};

/**
 * Validates req.query against a Zod schema.
 */
export const validateQuery = (schema) => (req, _res, next) => {
  req.validatedQuery = schema.parse(req.query ?? {});
  return next();
};

/**
 * Validates req.params against a Zod schema.
 */
export const validateParams = (schema) => (req, _res, next) => {
  req.validatedParams = schema.parse(req.params ?? {});
  return next();
};
