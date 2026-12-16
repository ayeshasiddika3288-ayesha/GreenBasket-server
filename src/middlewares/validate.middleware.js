/**
 * Validates and strips req.body against a Zod schema to prevent mass assignment.
 */
export const validateBody = (schema) => (req, _res, next) => {
  req.validatedBody = schema.parse(req.body ?? {});
  return next();
};
