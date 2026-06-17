import React, { useState } from "react";
import { Button, Input, Form, Card, message } from "antd";
import api from "./api";

const Login = ({ onLogin }) => {
  const [loading, setLoading] = useState(false);

  const onFinish = ({ username, password }) => {
    setLoading(true);
    api
      .post("/api/login/", { username, password })
      .then((r) => {
        // Сохраняем токен, если он пришёл
        if (r.data && r.data.access_token) {
          localStorage.setItem("token", r.data.access_token);
          message.success("Вход выполнен!");
          onLogin(); // обновит состояние авторизации
        } else {
          message.error("Ошибка входа: токен не получен");
        }
      })
      .catch((e) => {
        if (e.response && e.response.status === 401) {
          message.error("Неверный логин или пароль");
        } else {
          message.error("Ошибка авторизации или соединения");
        }
      })
      .finally(() => setLoading(false));
  };

  return (
    <div style={{
      display: "flex", height: "100vh", alignItems: "center",
      justifyContent: "center", background: "#f5f6fa"
    }}>
      <Card style={{ minWidth: 360 }}>
        <h2 style={{ marginBottom: 24, textAlign: "center" }}>Вход в систему</h2>
        <Form onFinish={onFinish} layout="vertical">
          <Form.Item
            name="username"
            label="Имя пользователя"
            rules={[{ required: true, message: "Введите имя пользователя" }]}
          >
            <Input autoFocus />
          </Form.Item>
          <Form.Item
            name="password"
            label="Пароль"
            rules={[{ required: true, message: "Введите пароль" }]}
          >
            <Input.Password />
          </Form.Item>
          <Form.Item>
            <Button type="primary" htmlType="submit" loading={loading} block>
              Войти
            </Button>
          </Form.Item>
        </Form>
      </Card>
    </div>
  );
};

export default Login;