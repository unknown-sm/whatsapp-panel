import axios from "axios";
const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || "", timeout: 30000 });
api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) { config.headers.Authorization = `Bearer ${token}`; }
  return config;
});
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const msg = error?.response?.data?.error;
    const url = error?.config?.url || "";
    if (
      status === 401 &&
      !url.includes("/api/auth/login") &&
      (msg === "Token invalido o expirado" || msg === "Token requerido")
    ) {
      localStorage.removeItem("token");
      delete axios.defaults.headers.common["Authorization"];
      if (typeof window !== "undefined" && window.location.pathname !== "/login") {
        window.location.assign("/login");
      }
    }
    return Promise.reject(error);
  },
);
export default api;