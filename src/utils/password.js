import bcrypt from "bcryptjs";

const SALT_ROUNDS = 12;

export const hashPassword = (plainPassword) => {
  return bcrypt.hash(plainPassword, SALT_ROUNDS);
};

export const verifyPassword = (plainPassword, passwordHash) => {
  if (!passwordHash) return Promise.resolve(false);
  return bcrypt.compare(plainPassword, passwordHash);
};
