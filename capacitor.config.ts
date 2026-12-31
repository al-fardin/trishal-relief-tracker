// Capacitor Hybrid Mobile Config — ready to package the Field App as a native Android APK
// Run: npm install @capacitor/core @capacitor/cli @capacitor/android && npx cap add android
const config = {
  appId: 'bd.gov.trishal.relieftracker',
  appName: 'ত্রিশাল জরিপ ট্র্যাকার',
  webDir: 'dist',
  server: {
    androidScheme: 'http',
    cleartext: true
  },
  plugins: {
    Geolocation: {
      enableHighAccuracy: true
    }
  }
};

export default config;
