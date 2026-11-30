import React from 'react'
import ReactDOM from 'react-dom/client'
import 'leaflet/dist/leaflet.css'
import './theme-vars.css'
import './styles.css'
import './simulation-sandbox.css'
import './pipeline-lookup.css'
import './gov.css'
import App from './App'

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>)
