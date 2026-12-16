import {
  assignStoreToManager,
  createAdminStore,
  getAdminOverviewStats,
  listAdminStores,
  listAdminTransactions,
  listStoreManagers,
  updateAdminProfile,
  updateAdminStore,
  updateAdminStoreStatus,
  updateStoreManagerStatus,
} from "../services/admin.service.js";
import { ApiResponse } from "../utils/ApiResponse.js";

export const getOverview = async (_req, res) => {
  const overview = await getAdminOverviewStats();
  res
    .status(200)
    .json(new ApiResponse(200, "Admin overview retrieved.", overview));
};

export const getStoreManagers = async (req, res) => {
  const result = await listStoreManagers(req.validatedQuery);
  res
    .status(200)
    .json(new ApiResponse(200, "Store managers retrieved.", result));
};

export const patchStoreManagerStatus = async (req, res) => {
  const manager = await updateStoreManagerStatus(
    req.validatedParams.id,
    req.validatedBody.status
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Store manager status updated.", { manager }));
};

export const patchStoreManagerAssignment = async (req, res) => {
  const manager = await assignStoreToManager(
    req.validatedParams.id,
    req.validatedBody
  );
  res
    .status(200)
    .json(
      new ApiResponse(200, "Store manager assignment updated.", { manager })
    );
};

export const getStores = async (req, res) => {
  const result = await listAdminStores(req.validatedQuery);
  res.status(200).json(new ApiResponse(200, "Stores retrieved.", result));
};

export const postStore = async (req, res) => {
  const store = await createAdminStore(req.validatedBody);
  res.status(201).json(new ApiResponse(201, "Store created.", { store }));
};

export const patchStore = async (req, res) => {
  const store = await updateAdminStore(
    req.validatedParams.id,
    req.validatedBody
  );
  res.status(200).json(new ApiResponse(200, "Store updated.", { store }));
};

export const patchStoreStatus = async (req, res) => {
  const store = await updateAdminStoreStatus(
    req.validatedParams.id,
    req.validatedBody.isActive
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Store status updated.", { store }));
};

export const getTransactions = async (req, res) => {
  const result = await listAdminTransactions(req.validatedQuery);
  res
    .status(200)
    .json(new ApiResponse(200, "Transactions retrieved.", result));
};

export const getProfile = (req, res) => {
  res.status(200).json(
    new ApiResponse(200, "Admin profile retrieved.", {
      profile: req.user.toSafeObject(),
    })
  );
};

export const patchProfile = async (req, res) => {
  const profile = await updateAdminProfile(
    req.user._id.toString(),
    req.validatedBody
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Admin profile updated.", { profile }));
};
