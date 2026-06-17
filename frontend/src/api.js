import axios from "axios";

// Если фронт и бэкенд на одном сервере — оставь baseURL пустым.
// Если на разных (например, бекенд на 8000), пропиши полный адрес:
// const api = axios.create({ baseURL: "http://localhost:8000" });
const api = axios.create({});

// --- Request Interceptor: Добавляем JWT токен во все запросы ---
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem("token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// --- Response Interceptor: Перехватываем 401 и чистим токен/делаем редирект ---
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response && error.response.status === 401) {
      // Чистим токен — пользователь неавторизован
      localStorage.removeItem("token");
      // Редирект на логин (можно кастомизировать)
      if (window.location.pathname !== "/login") {
        window.location.href = "/login";
      }
    }
    return Promise.reject(error);
  }
);

export default api;