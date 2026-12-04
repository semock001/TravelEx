// Öffentliche App-Kennungen für die Cloud-Sicherung (keine Geheimnisse – dürfen im öffentlichen Repo stehen).
// googleClientId: OAuth-Client-ID (Typ „Webanwendung“), Scope drive.file, JS-Ursprung https://semock001.github.io
// dropboxAppKey:  App-Key einer Dropbox-App mit Zugriffstyp „App folder“ (PKCE, ohne App-Secret)
// Leer = Anbieter in der App ausgegraut. Zum Testen können eigene Kennungen in den Einstellungen eingetragen werden.
export const CONFIG = {
  googleClientId: '710496165929-ddv73k4top64emtk24l0cmeq0nfphmtr.apps.googleusercontent.com',
  dropboxAppKey: 'e5c7teistskhvn3', // Dropbox-App „TravelEx“ (App folder)
};
