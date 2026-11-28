import { Component } from 'react'
import { createRoot } from 'react-dom/client'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import './index.css'
import App from './App.jsx'

class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }
  static getDerivedStateFromError(error) {
    return { error }
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{
          minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center',
          justifyContent: 'center', background: '#050507', color: '#f4f6fa', fontFamily: 'sans-serif',
          padding: 24, textAlign: 'center', gap: 12,
        }}>
          <h2 style={{ margin: 0 }}>Mars Atlas hit a graphics hiccup</h2>
          <p style={{ color: '#9499a6', maxWidth: 420, margin: 0 }}>
            {String(this.state.error?.message || this.state.error)}
          </p>
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: '10px 20px', borderRadius: 999, border: '1px solid rgba(56,189,248,0.45)',
              background: 'rgba(56,189,248,0.16)', color: '#f4f6fa', cursor: 'pointer', fontWeight: 600,
            }}
          >
            Reload Mars Atlas
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
)
