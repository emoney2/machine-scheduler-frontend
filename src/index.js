// src/index.js
import React from 'react';
import ReactDOM from 'react-dom';
import { BrowserRouter } from 'react-router-dom';
import "./axios-setup";
import axios from 'axios';
import "./index.css";

// Always include cookies on API requests so the session stays alive
axios.defaults.withCredentials = true;     // ← and this

// The wholesale portal (/portal) is its own small app: customers never download the
// shop app, and the shop app's login redirects never run for them.
// It also owns its own address (jrclientportal.com), where nothing else ever loads.
const isPortal =
  /(^|\.)jrclientportal\.com$/i.test(window.location.hostname || "") ||
  /^\/portal(\/|$)/.test(window.location.pathname || "");

const load = isPortal ? import('./portal/PortalApp') : import('./App');

load.then(({ default: Root }) => {
  ReactDOM.render(
    <BrowserRouter>
      <Root />
    </BrowserRouter>,
    document.getElementById('root')
  );
});
