import { createContext, useContext, useState } from 'react';
import { api, getStoredUser, setAuthStorage } from '../services/api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => getStoredUser());

  async function signup(payload) {
    const data = await api.signup(payload);
    setAuthStorage(data.token, data.user);
    setUser(data.user);
    return data.user;
  }

  async function login(payload) {
    const data = await api.login(payload);
    setAuthStorage(data.token, data.user);
    setUser(data.user);
    return data.user;
  }

  function logout() {
    setAuthStorage('', null);
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, signup, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
