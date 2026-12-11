// The words of where the layers of the OCC maps are kept (Capas en la cuenta, 10 December 2026, ui/LayerScopeField.jsx),
// shared by «Capas» and «Clima»: the field «Guardar cambios en», where each choice comes from, «Restablecer» and the line
// that says how the choices are kept, in the tú of the converted OCC screens. Spanish and English carry the same keys
// (layerSavingMessages.test.js).

export const layerSavingMessages = {
  es: {
    scope: {
      legend: 'Guardar cambios en',
      screen: 'Solo esta pantalla',
      general: 'Todas las pantallas',
    },
    // Where the value of a key comes from: this screen's own choice, the general one, or the default of the view.
    origin: {
      screen: 'Esta pantalla',
      general: 'General',
      default: 'Por omisión',
    },
    reset: {
      screen: 'Restablecer esta pantalla',
      general: 'Restablecer todas las pantallas',
      askScreen: '¿Restablecer esta pantalla? Se borran sus elecciones propias y vuelven las generales o las de la vista.',
      askGeneral: '¿Restablecer todas las pantallas? Se borran todas tus elecciones, las generales y las de cada '
        + 'pantalla, y vuelven las de la vista.',
      confirm: 'Restablecer',
      cancel: 'Cancelar',
      // Why «Restablecer» has nothing to do.
      nothingScreen: 'Esta pantalla no tiene elecciones propias.',
      nothingGeneral: 'No tienes capas elegidas: cada vista muestra las suyas.',
    },
    status: {
      saved: 'Guardado en tu cuenta',
      // Saved, with nothing chosen yet (or everything reset).
      fresh: 'Lo que elijas se guarda en tu cuenta',
      saving: 'Guardando…',
      loading: 'Leyendo tu cuenta…',
      offline: 'Sin conexión: se guardará al volver',
      retrying: 'Error del servidor: se volverá a intentar',
      conflict: 'Otra sesión cambió las capas a la vez: se volverá a intentar',
      session: 'Renovando tu sesión: se volverá a intentar',
      local: 'Solo en este navegador',
      memory: 'Solo mientras esta página esté abierta',
    },
    // Why the choices stay in this browser only.
    reason: {
      unsupported: 'El servidor todavía no guarda las capas en la cuenta.',
      unauthorized: 'La sesión terminó: inicia sesión de nuevo para guardarlas en tu cuenta.',
      forbidden: 'Tu cuenta no tiene permiso para guardar capas.',
      rejected: 'El servidor no aceptó estas capas.',
    },
  },
  en: {
    scope: {
      legend: 'Save changes to',
      screen: 'This screen only',
      general: 'All screens',
    },
    origin: {
      screen: 'This screen',
      general: 'General',
      default: 'Default',
    },
    reset: {
      screen: 'Reset this screen',
      general: 'Reset all screens',
      askScreen: 'Reset this screen? Its own choices are cleared and the general ones or the view\'s apply again.',
      askGeneral: 'Reset all screens? All your choices are cleared, the general ones and each screen\'s, and the '
        + 'view\'s apply again.',
      confirm: 'Reset',
      cancel: 'Cancel',
      nothingScreen: 'This screen has no choices of its own.',
      nothingGeneral: 'You have chosen no layers: each view shows its own.',
    },
    status: {
      saved: 'Saved to your account',
      fresh: 'What you choose is saved to your account',
      saving: 'Saving…',
      loading: 'Reading your account…',
      offline: 'Offline: it will be saved when you are back online',
      retrying: 'Server error: it will be tried again',
      conflict: 'Another session changed the layers at the same time: it will be tried again',
      session: 'Renewing your session: it will be tried again',
      local: 'Only in this browser',
      memory: 'Only while this page is open',
    },
    reason: {
      unsupported: 'The server does not keep the layers in the account yet.',
      unauthorized: 'Your session ended: sign in again to save them to your account.',
      forbidden: 'Your account is not allowed to save layers.',
      rejected: 'The server did not accept these layers.',
    },
  },
};
