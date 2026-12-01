import Cookies from './sessionStorage.js'

function getAccessToken() {
  return Cookies.get('access-token') || null
}

export default getAccessToken
