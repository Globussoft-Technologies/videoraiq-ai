import { Navigate } from 'react-router-dom'
import Cookies from '../../utils/sessionStorage.js'

const RequireAuth = ({ children }) => {
  const token = Cookies.get('access-token')
  if (!token) return <Navigate to="/admin-login" replace />
  return children
}

export default RequireAuth
