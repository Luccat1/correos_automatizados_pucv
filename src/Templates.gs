/**
 * Templates.gs
 * Registry of email templates for the Unified Email System PUCV.
 */

// Private registry to store templates
const _REGISTRY = {};

/**
 * Registers a template object into the system.
 * @param {Object} template
 * @param {string} template.id - Unique identifier.
 * @param {string} template.name - Display name in Spanish.
 * @param {Array.<string>} template.requiredHeaders - Array of required column names.
 * @param {Function} template.buildHtml - Function(data) => inner HTML.
 * @param {Function} template.processRow - Function(row, headers, rowIndex) => data object | null.
 */
function registerTemplate(template) {
  // Validation
  const requiredFields = ['id', 'name', 'buildHtml', 'processRow'];
  requiredFields.forEach(field => {
    if (!template[field]) {
      throw new Error(`Template missing required field: ${field}`);
    }
  });

  _REGISTRY[template.id] = template;
  console.log(`Template registered: ${template.id} (${template.name})`);
}

/**
 * Retrieves a registered template by its ID.
 * @param {string} id
 * @returns {Object|null}
 */
function getTemplate(id) {
  return _REGISTRY[id] || null;
}

/**
 * Lists all registered templates with metadata for the selector UI.
 * @returns {Array.<Object>} [{ id, name, description, requiredHeaders, configKeys }]
 */
function listTemplates() {
  return Object.keys(_REGISTRY).map(id => ({
    id: id,
    name: _REGISTRY[id].name,
    description: _REGISTRY[id].description || '',
    requiredHeaders: _REGISTRY[id].requiredHeaders || [],
    configKeys: _REGISTRY[id].configKeys || []
  }));
}

// --- TEMPLATE DEFINITIONS ---

/**
 * Certificate Template
 * Handles Drive sharing and certificate link delivery.
 */
const certificateTemplate = {
  id: 'certificate',
  name: 'Envío de Certificados',
  description: 'Envío de certificados con enlace a Google Drive y CC institucional.',
  requiredHeaders: ['nombre', 'correo', 'enlace'],
  configKeys: ['program_name'],
  senderName: 'PUCV',
  statusColumn: 'Estado',
  headerTitle: 'ENVÍO DE CERTIFICADOS',
  footerLines: ['Pontificia Universidad Católica de Valparaíso'],

  /**
   * Processes a row for the certificate template.
   * @param {Array} row - Row data.
   * @param {Object} headers - Header mapping.
   * @param {number} rowIndex - 1-based row index.
   * @returns {Object|null}
   */
  processRow: function(row, headers, rowIndex, extraData) {
    const nombre = requiredCell(row, headers['nombre'], 'Nombre', rowIndex);
    const apellido = safeCell(row, headers['apellido']);
    const correo = requiredCell(row, headers['correo'], 'Correo', rowIndex);
    const enlace = requiredCell(row, headers['enlace'], 'Enlace', rowIndex);

    return {
      fileId: extractFileId(enlace),
      nombre: nombre,
      apellido: apellido,
      correo: correo,
      certificateUrl: enlace,
      firstName: extractFirstName(nombre, "estudiante"),
      programName: (extraData && extraData.configExtras && extraData.configExtras.program_name) || this.defaults?.programName
    };
  },

  /**
   * Side effect run by _executeBatch right before a real send (never for previews, tests or drafts).
   * @param {Object} data - Result of processRow.
   */
  beforeSend: function(data) {
    if (!data.fileId) return;
    const shareResult = shareFileAsViewer(data.fileId, data.correo);
    if (!shareResult.success) {
      throw new Error('No se pudo compartir el archivo ' + data.fileId + (shareResult.error ? ': ' + shareResult.error : ''));
    }
  },

  /**
   * Builds the HTML content for the certificate email.
   * @param {Object} data
   * @returns {string}
   */
  buildHtml: function(data) {
    const programName = data.programName || "un programa académico";
    const greeting = data.nombre ? `Estimado/a <strong>${data.firstName}</strong>:` : "Estimado/a estudiante:";
    
    let content = `<p>${greeting}</p>`;
    content += `<p>Nos es grato informarte que tu certificado de finalización de <strong>${programName}</strong> ya se encuentra disponible.</p>`;
    content += buildButton("Ver Certificado", data.certificateUrl);
    content += buildInfoBox("Para una mejor visualización, te recomendamos abrir el enlace desde un computador. Si tienes problemas para acceder, asegúrate de estar usando el correo electrónico registrado.");
    content += `<p>Atentamente,<br>Equipo PUCV</p>`;

    return content;
  }
};

/**
 * Confirmation Template
 * Handles course opening confirmations with dynamic CCs and discount codes.
 */
const confirmationTemplate = {
  id: 'confirmation',
  name: 'Confirmación de Apertura',
  description: 'Confirmación de inicio de curso con detalles de pago. Columna opcional codigo_descuento para un código por persona.',
  requiredHeaders: ['nombre', 'correo', 'idioma', 'nivel', 'horario'],
  optionalHeaders: ['codigo_descuento'],
  configKeys: ['payment_url', 'payment_deadline', 'refund_form_url'],
  senderName: 'Programa Idiomas PUCV',
  statusColumn: 'Estado',
  headerTitle: 'CONFIRMACIÓN DE APERTURA DE CURSO',
  footerLines: ['Programa Idiomas PUCV', 'Dirección General de Asuntos Internacionales', 'PUCV'],
  
  // Default configurations that can be overridden by data
  defaults: {
    paymentUrl: "https://vaf.ucv.cl:8446/PortalEventos/evento.jsp?id=1521",
    paymentDeadline: "el domingo a las 23:59 hrs",
    ccMapping: {
      "alemán": "alina.neumeyer@pucv.cl, jana.strohbach@pucv.cl, idiomas@pucv.cl",
      "inglés": "idiomas@pucv.cl",
      "default": "idiomas@pucv.cl"
    }
  },

  processRow: function(row, headers, rowIndex, extraData) {
    const nombre = requiredCell(row, headers['nombre'], 'Nombre', rowIndex);
    const correo = requiredCell(row, headers['correo'], 'Correo', rowIndex);
    const idioma = requiredCell(row, headers['idioma'], 'Idioma', rowIndex);
    const nivel = requiredCell(row, headers['nivel'], 'Nivel', rowIndex);
    const horario = requiredCell(row, headers['horario'], 'Horario', rowIndex);
    const plazo = safeCell(row, headers['plazo']);
    const esContinuacion = safeCell(row, headers['es_continuacion']);

    // Determine CC based on language
    const langKey = idioma.toLowerCase();
    let cc = this.defaults.ccMapping['default'];
    for (const key in this.defaults.ccMapping) {
      if (langKey.includes(key)) {
        cc = this.defaults.ccMapping[key];
        break;
      }
    }

    const extras = extraData ? extraData.configExtras : {};

    return {
      nombre, correo, idioma, nivel, horario,
      plazo: (plazo ? formatDateEs(plazo) : null) || extras.payment_deadline || this.defaults.paymentDeadline,
      esContinuacion,
      firstName: extractFirstName(nombre, "estudiante"),
      cc,
      paymentUrl: extras.payment_url || this.defaults.paymentUrl,
      discountCode: safeCell(row, headers['codigo_descuento']) || null,
      refundFormUrl: extras.refund_form_url || null
    };
  },

  buildHtml: function(data) {
    const greeting = data.nombre ? `Estimado/a <strong>${data.firstName}</strong>:` : "Estimado/a estudiante:";
    let content = `<p>${greeting}</p>`;
    content += `<p>Te informamos con gusto la <strong>apertura del curso</strong> en el cual te has preinscrito:</p>`;
    
    const courseInfo = `<strong>Idioma:</strong> ${data.idioma}<br><strong>Nivel:</strong> ${data.nivel}<br><strong>Horario:</strong> ${data.horario}`;
    content += buildInfoBox(courseInfo);

    content += `<p>Para asegurar tu cupo, te solicitamos realizar el pago correspondiente antes de <strong>${data.plazo}</strong>.</p>`;
    
    if (data.discountCode) {
      content += buildWarningBox(`<strong>Código de Descuento:</strong> ${data.discountCode}<br>Por favor, ingrésalo al momento de pagar para aplicar tu tarifa preferencial.`);
    }

    content += buildButton("Ir al Portal de Pagos", data.paymentUrl);
    content += `<p>Si tienes dificultades con el proceso de pago, por favor responde a este correo adjuntando una captura de pantalla del error.</p>`;

    if (data.refundFormUrl) {
      content += `<p>Si este horario no te acomoda, puedes solicitar la devolución de tu inscripción completando el siguiente formulario: <a href="${data.refundFormUrl}">Solicitar devolución</a>.</p>`;
    }

    content += `<p>¡Te esperamos!</p>`;

    return content;
  }
};

/**
 * Payment Reminder Template
 * Urgent notice about payment deadlines.
 */
const paymentReminderTemplate = {
  id: 'payment_reminder',
  name: 'Recordatorio de Pago',
  description: 'Recordatorio urgente de plazo de pago con estilo destacado.',
  requiredHeaders: ['nombre', 'correo', 'idioma', 'nivel'],
  configKeys: ['deadline_text', 'payment_url'],
  senderName: 'Programa Idiomas PUCV',
  statusColumn: 'Estado Recordatorio',
  headerTitle: 'RECORDATORIO DE PAGO',
  footerLines: ['Programa Idiomas PUCV', 'PUCV'],
  
  defaults: {
    deadlineText: "viernes a las 12:00 hrs",
    paymentUrl: "https://vaf.ucv.cl:8446/PortalEventos/evento.jsp?id=1521"
  },

  processRow: function(row, headers, rowIndex, extraData) {
    const nombre = requiredCell(row, headers['nombre'], 'Nombre', rowIndex);
    const correo = requiredCell(row, headers['correo'], 'Correo', rowIndex);
    const idioma = safeCell(row, headers['idioma']);
    const nivel = safeCell(row, headers['nivel']);

    const extras = extraData ? extraData.configExtras : {};

    return {
      nombre, correo, idioma, nivel,
      firstName: extractFirstName(nombre, "estudiante"),
      deadlineText: extras.deadline_text || this.defaults.deadlineText,
      paymentUrl: extras.payment_url || this.defaults.paymentUrl
    };
  },

  buildHtml: function(data) {
    const deadline = data.deadlineText;
    const url = data.paymentUrl;
    const greeting = data.nombre ? `Hola <strong>${data.firstName}</strong>:` : "Hola:";

    let content = `<p>${greeting}</p>`;
    content += `<p>Te contactamos de manera <strong>urgente</strong> para recordarte que el plazo para la reserva de tu cupo en los cursos de idiomas vence impostergablemente este <strong>${deadline}</strong>.</p>`;
    
    content += buildButton("Pagar con Webpay", url);

    content += buildWarningBox(`<strong>Importante:</strong> Si el pago no se registra antes del plazo señalado, el sistema liberará automáticamente tu cupo para los estudiantes en lista de espera.`);

    content += `<p>Si ya realizaste el pago, por favor desestima este mensaje. En caso de dudas, puedes contactarnos directamente.</p>`;
    content += `<p>Saludos cordiales,<br>Programa Idiomas PUCV</p>`;

    return {
      content: content,
      alertBand: `&#128680; ¡ÚLTIMO PLAZO! Pago vence el ${deadline}`
    };
  }
};

/**
 * Placement Test Template
 * Delivery of portal credentials and instructions.
 */
const placementTestTemplate = {
  id: 'placement_test',
  name: 'Placement Test',
  description: 'Entrega de credenciales dinámicas para plataforma de test de nivel.',
  requiredHeaders: ['nombre', 'correo'],
  configKeys: ['platform_url', 'deadline_text', 'program_name', 'campos_credenciales', 'pdf_attachment_id'],
  senderName: 'PUCV',
  statusColumn: 'Reminder Status',
  headerTitle: 'CREDENCIALES PLACEMENT TEST',
  footerLines: ['Pontificia Universidad Católica de Valparaíso'],
  
  defaults: {
    platformUrl: "https://www.metritests.com/metrica/",
    deadlineText: "",
    programName: "Programa Idiomas PUCV",
    camposCredenciales: "User ID, Password"
  },

  processRow: function(row, headers, rowIndex, extraData) {
    const nombre = requiredCell(row, headers['nombre'], 'Nombre', rowIndex);
    const correo = requiredCell(row, headers['correo'], 'Correo', rowIndex);

    const extras = extraData ? extraData.configExtras : {};
    
    // Configurar qué campos vamos a extraer como credenciales (separados por coma)
    const camposColsStr = extras.campos_credenciales || this.defaults.camposCredenciales;
    const credCols = camposColsStr.split(',').map(s => s.trim()).filter(s => s.length > 0);
    
    const credentialsList = [];
    for (const col of credCols) {
      const colKey = col.toLowerCase();
      if (headers[colKey] !== undefined) {
        const val = requiredCell(row, headers[colKey], col, rowIndex);
        credentialsList.push({ label: col, value: val });
      } else {
        throw new Error(`Fila ${rowIndex}: En la hoja de datos no existe la columna requerida "${col}" (definida en campos_credenciales).`);
      }
    }

    let pdfId = extras.pdf_attachment_id ? extras.pdf_attachment_id.trim() : '';
    if (pdfId) {
      const urlMatch = pdfId.match(/\/d\/([a-zA-Z0-9_-]+)/);
      if (urlMatch) {
        pdfId = urlMatch[1];
      }
    }

    let attachments = [];
    if (pdfId) {
      try {
        // Same PDF for every row: fetch it once per run.
        const cache = extraData ? (extraData.pdfCache = extraData.pdfCache || {}) : {};
        cache[pdfId] = cache[pdfId] || DriveApp.getFileById(pdfId).getAs('application/pdf');
        attachments = [cache[pdfId]];
      } catch (e) {
        throw new Error(`Fila ${rowIndex}: No se pudo obtener el archivo PDF (ID: "${pdfId}"). Verifica que el valor en "pdf_attachment_id" sea correcto y que tengas permisos de lectura en Google Drive. (Detalle: ${e.message})`);
      }
    }

    return {
      nombre, correo, credentialsList,
      firstName: extractFirstName(nombre, "estudiante"),
      platformUrl: extras.platform_url || this.defaults.platformUrl,
      deadlineText: extras.deadline_text || this.defaults.deadlineText,
      programName: extras.program_name || this.defaults.programName,
      attachments
    };
  },

  buildHtml: function(data) {
    const greeting = data.nombre ? `Estimado/a <strong>${data.firstName}</strong>:` : "Estimado/a estudiante:";
    let content = `<p>${greeting}</p>`;
    content += `<p>Te hacemos llegar las credenciales de acceso para rendir tu <strong>Placement Test</strong> de <strong>${data.programName}</strong>.</p>`;
    
    let credentialsHtml = `<strong>Plataforma:</strong> <a href="${data.platformUrl}">${data.platformUrl}</a><br>`;
    
    data.credentialsList.forEach(cred => {
      credentialsHtml += `<strong>${cred.label}:</strong> ${cred.value}<br>`;
    });
    
    content += buildInfoBox(credentialsHtml);

    content += `<p><strong>Pasos para rendir el test:</strong></p>`;
    content += `<ol>
                  <li>Ingresa al enlace de la plataforma indicado arriba.</li>
                  <li>Inicia sesión con tus credenciales.</li>
                  <li>Sigue las instrucciones en pantalla para completar la evaluación.</li>
                </ol>`;

    content += buildButton("Acceder a la Plataforma", data.platformUrl);

    if (data.deadlineText) {
      content += buildWarningBox(`Recuerda que tienes hasta el día <strong>${data.deadlineText}</strong> para completar esta evaluación.`);
    }

    content += `<p>Si tienes problemas técnicos durante el test, por favor contáctanos a la brevedad.</p>`;
    content += `<p>Atentamente,<br>${data.programName}</p>`;

    return content;
  }
};

/**
 * Placement Follow-Up Template
 * Sends a thank-you email when the "Completado" column is filled,
 * asking the student to schedule an interview via Google Calendar.
 * Optional template meant to run on the same data sheet as placement_test.
 */
const placementFollowupTemplate = {
  id: 'placement_followup',
  name: 'Seguimiento Placement Test',
  description: 'Envía correo de agradecimiento tras completar el Placement Test e invita a agendar entrevista.',
  requiredHeaders: ['nombre', 'correo', 'completado'],
  configKeys: ['calendar_url', 'program_name'],
  senderName: 'PUCV',
  statusColumn: 'Estado Seguimiento',
  headerTitle: 'PLACEMENT TEST COMPLETADO',
  footerLines: ['Pontificia Universidad Católica de Valparaíso'],

  defaults: {
    calendarUrl: '',
    programName: 'Programa Idiomas PUCV'
  },

  processRow: function(row, headers, rowIndex, extraData) {
    // Only process rows where "Completado" has any value
    const completado = safeCell(row, headers['completado']);
    if (!completado) return skipRow('sin valor en "Completado"');

    const nombre = requiredCell(row, headers['nombre'], 'Nombre', rowIndex);
    const correo = requiredCell(row, headers['correo'], 'Correo', rowIndex);

    const extras = extraData ? extraData.configExtras : {};

    const calendarUrl = extras.calendar_url || this.defaults.calendarUrl;
    if (!calendarUrl) {
      throw new Error(`Fila ${rowIndex}: No se ha configurado "calendar_url" en la hoja Config. Este campo es obligatorio para el seguimiento.`);
    }

    return {
      nombre, correo,
      firstName: extractFirstName(nombre, 'estudiante'),
      programName: extras.program_name || this.defaults.programName,
      calendarUrl: calendarUrl
    };
  },

  buildHtml: function(data) {
    const greeting = data.nombre ? `Estimado/a <strong>${data.firstName}</strong>:` : 'Estimado/a estudiante:';
    let content = `<p>${greeting}</p>`;
    content += `<p>Queremos agradecerte por haber completado el <strong>Placement Test</strong> de <strong>${data.programName}</strong>. Tu compromiso con el proceso es muy valorado.</p>`;

    content += `<p>Como siguiente paso, te pedimos que agendes una <strong>entrevista</strong> lo antes posible seleccionando un horario disponible en el siguiente enlace:</p>`;

    content += buildButton('Agendar Entrevista', data.calendarUrl);

    content += buildWarningBox('<strong>Importante:</strong> Te recomendamos agendar tu entrevista a la brevedad, ya que los horarios disponibles son limitados.');

    content += `<p>Si tienes alguna duda o inconveniente para agendar, no dudes en responder a este correo.</p>`;
    content += `<p>¡Te esperamos!<br>${data.programName}</p>`;

    return content;
  }
};

/**
 * Code Delivery Template
 * Prominent display of unique codes (books, tests, etc.).
 */
const codeDeliveryTemplate = {
  id: 'code_delivery',
  name: 'Envío de Códigos',
  description: 'Entrega de códigos de acceso a materiales o plataformas.',
  requiredHeaders: ['nombre', 'correo', 'codigo'],
  configKeys: ['code_type'],
  senderName: 'Centro de Idiomas PUCV',
  statusColumn: 'enviado',
  headerTitle: 'ENTREGA DE CÓDIGO',
  footerLines: ['Centro de Idiomas PUCV', 'PUCV'],

  processRow: function(row, headers, rowIndex, extraData) {
    const nombre = requiredCell(row, headers['nombre'], 'Nombre', rowIndex);
    const correo = requiredCell(row, headers['correo'], 'Correo', rowIndex);
    const codigo = requiredCell(row, headers['codigo'], 'Código', rowIndex);
    
    const extras = extraData ? extraData.configExtras : {};
    const tipo = safeCell(row, headers['tipo_opcional']) || extras.code_type || "de acceso";

    return {
      nombre, correo, codigo, tipo,
      firstName: extractFirstName(nombre, "estudiante")
    };
  },

  buildHtml: function(data) {
    const greeting = data.nombre ? `Hola <strong>${data.firstName}</strong>:` : "Hola:";
    let content = `<p>${greeting}</p>`;
    content += `<p>A continuación te hacemos entrega de tu código <strong>${data.tipo}</strong> solicitado:</p>`;
    
    content += `
      <div style="text-align: center; margin: 30px 0; padding: 20px; background-color: #f4f4f4; border: 2px dashed ${COLORS.primary}; border-radius: 8px;">
        <span style="font-size: 24px; font-weight: bold; font-family: monospace; color: ${COLORS.primary}; letter-spacing: 2px;">${data.codigo}</span>
      </div>
    `;

    content += buildInfoBox("Este código es para uso personal. Te recomendamos copiarlo y pegarlo directamente en la plataforma correspondiente para evitar errores de transcripción.");
    
    content += `<p>Si el código presenta algún error al ser activado, por favor responde a este correo adjuntando una foto del problema.</p>`;
    content += `<p>Saludos,<br>Centro de Idiomas PUCV</p>`;

    return content;
  }
};

/**
 * Report Delivery Template
 * Complex template with cross-sheet lookup and alias sending.
 */
const reportDeliveryTemplate = {
  id: 'report_delivery',
  name: 'Entrega de Informes',
  description: 'Envío de informes de evaluación docente compartidos por Drive.',
  // Operador: renombrar columnas en Datos_report_delivery a: profesor, curso, doc_id, url_informe
  // Tambien renombrar columnas en hoja Directorio a: nombre, correo, cc
  requiredHeaders: ['profesor', 'curso', 'doc_id', 'url_informe'],
  configKeys: ['directory_sheet_name'],
  senderName: 'Unidad de Evaluación Docente CELE',
  senderAlias: 'cele.dgai@pucv.cl',
  statusColumn: 'Estado',
  headerTitle: 'RESULTADOS EVALUACIÓN DOCENTE',
  footerLines: ['Unidad de Evaluación Docente', 'Centro de Estudios y Enseñanza de Lenguas Extranjeras', 'PUCV'],

  /**
   * Special helper for professor lookup using mapHeaders-based column access.
   * @param {string} professorName
   * @param {Array.<Array>} directoryRows
   * @param {Object} dirHeaders - mapHeaders result for the Directorio sheet
   * @returns {Object|null}
   */
  directoryLookup: function(professorName, directoryRows, dirHeaders) {
    if (!professorName || !directoryRows || !dirHeaders) return null;
    const searchName = professorName.toLowerCase().trim();
    for (const dRow of directoryRows) {
      const dName = String(safeCell(dRow, dirHeaders['nombre'])).toLowerCase().trim();
      if (dName === searchName) {
        return {
          email: safeCell(dRow, dirHeaders['correo']),
          cc: safeCell(dRow, dirHeaders['cc'])
        };
      }
    }
    return null;
  },

  processRow: function(row, headers, rowIndex, extraData) {
    const professorName = requiredCell(row, headers['profesor'], 'Profesor', rowIndex);
    const course = requiredCell(row, headers['curso'], 'Curso', rowIndex);
    const docId = requiredCell(row, headers['doc_id'], 'Doc ID', rowIndex);
    const reportUrl = requiredCell(row, headers['url_informe'], 'URL Informe', rowIndex);

    // Lookup email in directory (passed via extraData)
    const directoryData = extraData ? extraData.directoryRows : null;
    const dirHeaders = extraData ? extraData.dirHeaders : null;
    const lookup = this.directoryLookup(professorName, directoryData, dirHeaders);

    if (!lookup || !lookup.email) {
      throw new Error('Profesor no encontrado en Directorio: ' + professorName);
    }

    return {
      docId,
      to: lookup.email,
      cc: lookup.cc,
      professorName,
      course,
      reportUrl,
      firstName: extractFirstName(professorName) // No fallback needed for professor
    };
  },

  /** Shares the report right before a real send (never for previews, tests or drafts). */
  beforeSend: function(data) {
    const shareResult = shareFileAsViewer(data.docId, data.to);
    if (!shareResult.success) {
      throw new Error('No se pudo compartir el archivo ' + data.docId + (shareResult.error ? ': ' + shareResult.error : ''));
    }
  },

  buildHtml: function(data) {
    let content = `<p>Estimado/a docente <strong>${data.professorName}</strong>:</p>`;
    content += `<p>Junto con saludarte cordialmente, la Unidad de Evaluación Docente hace entrega de los resultados de la encuesta de percepción estudiantil para el siguiente curso:</p>`;
    
    content += buildInfoBox(`<strong>Curso:</strong> ${data.course}`);

    content += `<p>Puedes acceder al informe detallado haciendo clic en el siguiente botón:</p>`;
    content += buildButton("Ver Informe de Evaluación", data.reportUrl);

    content += `<p>Este informe es confidencial y tiene como objetivo apoyar la mejora continua de los procesos de enseñanza y aprendizaje.</p>`;
    content += `<p>Atentamente,<br>Unidad de Evaluación Docente CELE</p>`;

    return content;
  }
};

/**
 * Survey Template — encuestas anónimas de seguimiento (inicial, intermedia, final).
 * Tres formularios comunes a todos los cursos; el enlace trae el código de curso prellenado.
 *
 * Hoja de datos: nombre, correo, codigo_curso (ej. ALE-A1.1-80-2027-1-01).
 *
 * configKeys:
 *   survey_url   — enlace prellenado del formulario con el marcador {codigo} donde va el código de curso
 *                  (Forms: ⋮ → Obtener vínculo prellenado, escribir {codigo} en "Código de curso").
 *   survey_type  — "inicial", "intermedia" o "final" (obligatorio; define duración y texto).
 *   program_name — nombre del curso mostrado en el cuerpo
 *   deadline     — fecha de cierre (la guía cierra 7 días después del envío)
 *   extra_note   — nota libre opcional
 */
const SURVEY_TYPES = {
  inicial:    { label: 'inicial',    minutes: '3 minutos',   intro: 'Con tus respuestas podemos corregir a tiempo lo que no esté funcionando en tu curso.' },
  intermedia: { label: 'intermedia', minutes: '2 a 3 minutos', intro: 'Vamos en la mitad del curso: con tus respuestas ajustamos lo que haga falta para la segunda parte.' },
  final:      { label: 'final',      minutes: '5 a 6 minutos', intro: 'Con ella evaluamos el curso y la labor docente, y planificamos el próximo semestre.' }
};

// IDIOMA(3 letras)-NIVEL(A1 o A1.1)-HORAS(40|80)-AÑO-SEMESTRE(1|2)-SECCIÓN(2 dígitos)
const SURVEY_COURSE_CODE = /^[A-Z]{3}-[A-C][1-2](\.[1-2])?-(40|80)-\d{4}-[12]-\d{2}$/;

function _surveyType(raw) {
  const t = String(raw || '').trim().toLowerCase().replace(/^encuesta\s+/, '');
  const key = t.startsWith('inic') ? 'inicial' : t.startsWith('inter') ? 'intermedia' : t.startsWith('fin') ? 'final' : null;
  if (!key) throw new Error('survey_type debe ser "inicial", "intermedia" o "final" (valor actual: "' + raw + '").');
  return SURVEY_TYPES[key];
}

const surveyTemplate = {
  id: 'survey',
  name: 'Encuesta de Seguimiento',
  description: 'Encuesta anónima inicial, intermedia o final. El enlace lleva el código de curso (columna codigo_curso).',
  requiredHeaders: ['nombre', 'correo', 'codigo_curso'],
  configKeys: ['survey_url', 'survey_type', 'program_name', 'deadline', 'extra_note'],
  senderName: 'Programa Idiomas PUCV',
  statusColumn: 'Estado Encuesta',
  headerTitle: 'ENCUESTA DE SEGUIMIENTO',
  footerLines: ['Programa Idiomas PUCV', 'Pontificia Universidad Católica de Valparaíso'],
  isReminder: false,

  // Hoja de ayuda que _generateSheets crea junto a Config y Datos (filas de 3 columnas; título si la fila trae solo la 1.ª)
  guideSheet: 'Guía_Códigos',
  guideRows: [
    ['CÓDIGO DE CURSO', '', ''],
    ['Formato', 'IDIOMA-NIVEL-HORAS-AÑO-SEMESTRE-SECCIÓN', 'Seis partes separadas por guion, sin espacios'],
    ['Parte', 'Qué es', 'Ejemplo'],
    ['IDIOMA', 'ALE alemán · FRA francés · ING inglés · ITA italiano', 'ALE'],
    ['NIVEL', 'Nivel completo (A1) o con subnivel si el curso es una mitad (A1.1). Un curso de 80 h puede ser A1; el mismo nivel en 40 h se divide en A1.1 y A1.2', 'A1, A1.1, B1.2'],
    ['HORAS', 'Duración del curso: 40 u 80', '80'],
    ['AÑO', 'Año con 4 dígitos', '2027'],
    ['SEMESTRE', '1 o 2', '1'],
    ['SECCIÓN', 'Número de sección con 2 dígitos', '01, 02'],
    ['Validación', 'El sistema rechaza la fila si el código no cumple el formato. Las minúsculas se pasan a mayúsculas solas', 'alemán-A1-80-2027-1-1 → error'],
    ['Ejemplo completo 1', 'ALE-A1.1-80-2027-1-01', 'Alemán A1.1, 80 horas, 2027 semestre 1, sección 1'],
    ['Ejemplo sin subnivel', 'ITA-A1-80-2027-1-01', 'Italiano A1 completo, 80 horas'],
    ['Ejemplo completo 2', 'ING-B1.2-40-2027-1-02', 'Inglés B1.2, 40 horas, 2027 semestre 1, sección 2'],
    ['', '', ''],
    ['HOJA DE DATOS', '', ''],
    ['nombre', 'Nombre del estudiante (solo para el saludo del correo)', 'Ana Pérez'],
    ['correo', 'Correo del estudiante', 'ana@correo.cl'],
    ['codigo_curso', 'Código de SU curso. Todos los de una sección llevan el mismo', 'ALE-A1.1-80-2027-1-01'],
    ['Estado Encuesta', 'Lo completa el sistema: Enviado / error / omitido. No editar', ''],
    ['', '', ''],
    ['CONFIG', '', ''],
    ['survey_type', 'inicial (inicio + 7 días) · intermedia (50 % del curso) · final (término − 10 días)', 'final'],
    ['survey_url', 'Enlace prellenado del formulario. Escriba {codigo} donde iría el código de curso', 'https://docs.google.com/forms/d/e/XXXX/viewform?usp=pp_url&entry.123456={codigo}'],
    ['deadline', 'Fecha de cierre (7 días después del envío), en texto', 'viernes 26 de marzo'],
    ['', '', ''],
    ['CÓMO OBTENER survey_url', '', ''],
    ['Paso 1', 'En Forms: menú ⋮ → Obtener vínculo prellenado', ''],
    ['Paso 2', 'En "Código de curso" escriba {codigo} (con llaves) y pulse Obtener vínculo', ''],
    ['Paso 3', 'Copie el enlace completo en Config → survey_url. Forms lo muestra como %7Bcodigo%7D: es lo mismo y funciona', ''],
    ['', '', ''],
    ['RECORDATORIO', 'A los 3 días, elija la plantilla "Recordatorio de Encuesta". Va a todo el curso y usa su propia columna de estado', '']
  ],

  defaults: {
    surveyUrl: "https://survey.pucv.cl/example?codigo={codigo}",
    programName: "tu curso actual"
  },

  processRow: function(row, headers, rowIndex, extraData) {
    const nombre = headers['nombre'] !== undefined ? safeCell(row, headers['nombre']) : '';
    const correo = requiredCell(row, headers['correo'], 'Correo', rowIndex);
    const codigo = String(requiredCell(row, headers['codigo_curso'], 'Código de curso', rowIndex)).trim().toUpperCase();
    if (!SURVEY_COURSE_CODE.test(codigo)) {
      throw new Error('Fila ' + rowIndex + ': código de curso "' + codigo + '" inválido. Formato: IDIOMA-NIVEL-HORAS-AÑO-SEMESTRE-SECCIÓN (ej. ALE-A1.1-80-2027-1-01 o ITA-A1-80-2027-1-01).');
    }
    const extras = extraData ? extraData.configExtras : {};
    const type = _surveyType(extras.survey_type);
    const baseUrl = extras.survey_url || this.defaults.surveyUrl;

    return {
      nombre, correo,
      firstName: extractFirstName(nombre, "estudiante"),
      surveyUrl: baseUrl.replace(/\{codigo\}|%7Bcodigo%7D/gi, encodeURIComponent(codigo)),
      programName: extras.program_name || this.defaults.programName,
      type,
      isReminder: this.isReminder,
      deadline: extras.deadline ? extras.deadline.trim() : null,
      extraNote: extras.extra_note || null
    };
  },

  buildHtml: function(data) {
    const greeting = data.nombre ? `Estimado/a <strong>${data.firstName}</strong>:` : "Estimado/a estudiante:";
    const t = data.type;

    let content = `<p>${greeting}</p>`;
    content += data.isReminder
      ? `<p>Te recordamos la encuesta <strong>${t.label}</strong> de <strong>${data.programName}</strong>. Si ya respondiste, ¡muchas gracias!</p>`
      : `<p>Te invitamos a responder la encuesta <strong>${t.label}</strong> de <strong>${data.programName}</strong>.</p>`;
    content += `<p>Toma unos ${t.minutes} y es <strong>anónima</strong>: no te pedimos nombre ni correo. ${t.intro}</p>`;

    content += buildButton("Responder encuesta", data.surveyUrl);

    if (data.deadline) {
      content += buildInfoBox(`Te pedimos responder antes del <strong>${data.deadline}</strong>.`);
    }
    if (t.label === 'final') {
      content += buildInfoBox(`Los comentarios sobre el/la docente se le entregan solo después de publicadas las notas finales.`);
    }
    if (data.extraNote) {
      content += buildInfoBox(data.extraNote);
    }

    content += `<p>Agradecemos de antemano tu tiempo y colaboración.</p>`;
    content += `<p>Atentamente,<br>Programa Idiomas PUCV</p>`;

    return content;
  }
};

// Recordatorio (día 3): va a todo el curso, con su propia columna de estado para no chocar con filas ya "Enviado".
const surveyReminderTemplate = Object.assign({}, surveyTemplate, {
  id: 'survey_reminder',
  name: 'Recordatorio de Encuesta',
  description: 'Recordatorio a todo el curso (encuesta anónima): "si ya respondiste, muchas gracias".',
  statusColumn: 'Estado Recordatorio',
  headerTitle: 'RECORDATORIO: ENCUESTA DE SEGUIMIENTO',
  isReminder: true
});

/**
 * Class Start Announcement — Students
 * Sends individual emails to each student confirming course details and professor contact.
 */
const classStartStudentsTemplate = {
  id: 'class_start_students',
  name: 'Inicio de Clases — Estudiantes',
  description: 'Confirma a cada estudiante el inicio de su curso con sala y datos del profesor.',
  requiredHeaders: ['nombre', 'correo', 'idioma', 'nivel', 'horario', 'sala', 'fecha_inicio', 'nombre_profesor', 'correo_profesor', 'es_profesor'],
  configKeys: [],
  statusColumn: 'Estado Inicio',
  senderName: 'Programa Idiomas PUCV',
  headerTitle: 'INICIO DE CLASES',
  footerLines: ['Programa Idiomas PUCV', 'Dirección General de Asuntos Internacionales', 'PUCV'],

  processRow: function(row, headers, rowIndex, extraData) {
    const esProfesor = String(safeCell(row, headers['es_profesor']) || '0').trim() === '1';
    if (esProfesor) return skipRow('es profesor (usa la plantilla de profesores)');

    // nombre is required: a blank name is a data-quality error. firstName falls back to the
    // 'estudiante' literal, but we want operators to fix their data rather than silently skip.
    const nombre          = requiredCell(row, headers['nombre'],          'Nombre',          rowIndex);
    const correo          = requiredCell(row, headers['correo'],          'Correo',          rowIndex);
    const idioma          = requiredCell(row, headers['idioma'],          'Idioma',          rowIndex);
    const nivel           = requiredCell(row, headers['nivel'],           'Nivel',           rowIndex);
    const horario         = requiredCell(row, headers['horario'],         'Horario',         rowIndex);
    const sala            = requiredCell(row, headers['sala'],            'Sala',            rowIndex);
    const fechaInicio     = requiredCell(row, headers['fecha_inicio'],    'Fecha Inicio',    rowIndex);
    const nombreProfesor  = requiredCell(row, headers['nombre_profesor'], 'Nombre Profesor', rowIndex);
    const correoProfesor  = requiredCell(row, headers['correo_profesor'], 'Correo Profesor', rowIndex);

    return {
      nombre, correo, idioma, nivel, horario, sala,
      fechaInicio: formatDateEs(fechaInicio),
      nombreProfesor, correoProfesor,
      firstName: extractFirstName(nombre, 'estudiante')
    };
  },

  buildHtml: function(data) {
    const greeting = `Estimado/a <strong>${data.firstName}</strong>:`;
    let content = `<p>${greeting}</p>`;
    content += `<p>Te informamos que tu curso ya tiene fecha de inicio confirmada:</p>`;

    const courseInfo = [
      `<strong>Fecha de inicio:</strong> ${data.fechaInicio}`,
      `<strong>Idioma:</strong> ${data.idioma}`,
      `<strong>Nivel:</strong> ${data.nivel}`,
      `<strong>Horario:</strong> ${data.horario}`,
      `<strong>Sala:</strong> ${data.sala}`,
      `<strong>Profesor/a:</strong> ${data.nombreProfesor}`,
      `<strong>Contacto:</strong> <a href="mailto:${data.correoProfesor}" style="color:${COLORS.primary};">${data.correoProfesor}</a>`
    ].join('<br>');
    content += buildInfoBox(courseInfo);

    content += `<p>Si tienes alguna consulta antes del inicio, puedes escribirle directamente a tu profesor/a.</p>`;
    content += `<p>¡Te esperamos!</p>`;

    return content;
  }
};

/**
 * Test: classStartStudentsTemplate.processRow
 * Run from the GAS editor and check the Execution Log.
 */
function testClassStartStudentsProcessRow() {
  const headers = {
    nombre: 0, correo: 1, idioma: 2, nivel: 3,
    horario: 4, sala: 5, nombre_profesor: 6, correo_profesor: 7, fecha_inicio: 8, es_profesor: 9
  };

  // Test 1: student row is processed
  const studentRow = ['Ana García', 'ana@test.com', 'Inglés', 'A2', 'L-J 8-9', 'E101', 'Prof. Smith', 'smith@pucv.cl', new Date('2026-04-01'), 0];
  const r1 = classStartStudentsTemplate.processRow(studentRow, headers, 2, {});
  if (r1.skip) throw new Error('FAIL test 1: student row should not return null');
  if (r1.correo !== 'ana@test.com') throw new Error('FAIL test 1: wrong correo — got: ' + r1.correo);
  if (r1.nombreProfesor !== 'Prof. Smith') throw new Error('FAIL test 1: wrong nombreProfesor — got: ' + r1.nombreProfesor);
  if (!r1.firstName) throw new Error('FAIL test 1: firstName should not be empty — got: ' + r1.firstName);
  Logger.log('PASS test 1: student row processed correctly (correo, nombreProfesor, firstName verified)');

  // Test 2: professor row (number 1) is skipped
  const profRow = ['Prof. Smith', 'smith@pucv.cl', 'Inglés', 'A2', 'L-J 8-9', 'E101', 'Prof. Smith', 'smith@pucv.cl', '', 1];
  if (classStartStudentsTemplate.processRow(profRow, headers, 3, {}).skip !== true) {
    throw new Error('FAIL test 2: professor row should return null');
  }
  Logger.log('PASS test 2: professor row (number 1) skipped');

  // Test 3: professor row (string "1") is also skipped — GAS can return strings from Text-formatted cells
  const profRowStr = ['Prof. Smith', 'smith@pucv.cl', 'Inglés', 'A2', 'L-J 8-9', 'E101', 'Prof. Smith', 'smith@pucv.cl', '', '1'];
  if (classStartStudentsTemplate.processRow(profRowStr, headers, 4, {}).skip !== true) {
    throw new Error('FAIL test 3: professor row with string "1" should return null');
  }
  Logger.log('PASS test 3: professor row (string "1") skipped');

  Logger.log('ALL TESTS PASSED: testClassStartStudentsProcessRow');
}

/**
 * Builds a normalized composite key for course grouping.
 * Lowercases and trims each component to prevent silent mismatches.
 * @param {string} idioma
 * @param {string} nivel
 * @param {string} horario
 * @returns {string}
 */
function _makeCourseKey(idioma, nivel, horario) {
  return [idioma, nivel, horario]
    .map(function(s) { return String(s || '').toLowerCase().trim(); })
    .join('|');
}

/**
 * Class Start Announcement — Professor
 * Sends one email per professor per course combination with the enrolled student list.
 */
const classStartProfessorTemplate = {
  id: 'class_start_professor',
  name: 'Inicio de Clases — Profesores',
  description: 'Notifica a cada profesor el inicio de su curso con la nómina de estudiantes inscritos.',
  requiredHeaders: ['nombre', 'correo', 'idioma', 'nivel', 'horario', 'sala', 'fecha_inicio', 'nombre_profesor', 'correo_profesor', 'es_profesor'],
  // nombre_profesor and correo_profesor are required here to enforce that the shared data sheet
  // is correctly set up for the students template. The professor template does not read these columns
  // from the professor row (professors use nombre/correo directly).
  configKeys: [],
  statusColumn: 'Estado Inicio Profesor',
  senderName: 'Programa Idiomas PUCV',
  headerTitle: 'INICIO DE CLASES',
  footerLines: ['Programa Idiomas PUCV', 'Dirección General de Asuntos Internacionales', 'PUCV'],

  /**
   * Pre-aggregates student rows into extraData.courseGroups keyed by idioma|nivel|horario.
   * Called once before row iteration by _executeBatch, menuSendTest, and menuPreview.
   * @param {Array.<Array>} rows - All data rows (header already removed).
   * @param {Object} headers - mapHeaders result.
   * @param {Object} extraData - Mutated in-place.
   */
  prepareExtraData: function(rows, headers, extraData) {
    const groups = {};
    rows.forEach(function(row) {
      const esProfesor = String(safeCell(row, headers['es_profesor']) || '0').trim() === '1';
      if (esProfesor) return;

      const idioma  = safeCell(row, headers['idioma'])  || '';
      const nivel   = safeCell(row, headers['nivel'])   || '';
      const horario = safeCell(row, headers['horario']) || '';
      if (!idioma && !nivel && !horario) return; // skip blank trailing rows
      const key = _makeCourseKey(idioma, nivel, horario);

      if (!groups[key]) groups[key] = [];
      groups[key].push({
        nombre: safeCell(row, headers['nombre']) || '',
        correo: safeCell(row, headers['correo']) || ''
      });
    });
    extraData.courseGroups = groups;
  },

  processRow: function(row, headers, rowIndex, extraData) {
    const esProfesor = String(safeCell(row, headers['es_profesor']) || '0').trim() === '1';
    if (!esProfesor) return skipRow('no es profesor');

    const nombre  = requiredCell(row, headers['nombre'],  'Nombre',  rowIndex);
    const correo  = requiredCell(row, headers['correo'],  'Correo',  rowIndex);
    const idioma  = requiredCell(row, headers['idioma'],  'Idioma',  rowIndex);
    const nivel   = requiredCell(row, headers['nivel'],   'Nivel',   rowIndex);
    const horario = requiredCell(row, headers['horario'], 'Horario', rowIndex);
    const sala        = requiredCell(row, headers['sala'],         'Sala',         rowIndex);
    const fechaInicio = requiredCell(row, headers['fecha_inicio'], 'Fecha Inicio', rowIndex);

    const key = _makeCourseKey(idioma, nivel, horario);
    const students = (extraData.courseGroups && extraData.courseGroups[key]) || [];

    if (students.length === 0) return skipRow('sin estudiantes coincidentes para ' + key);

    return {
      nombre, correo, idioma, nivel, horario, sala,
      fechaInicio: formatDateEs(fechaInicio),
      firstName: extractFirstName(nombre, 'profesor'),
      students: students
    };
  },

  buildHtml: function(data) {
    let content = `<p>Estimado/a Prof. <strong>${data.firstName}</strong>:</p>`;
    content += `<p>A continuación encontrará la información de su curso y la nómina de estudiantes inscritos:</p>`;

    const courseInfo = [
      `<strong>Fecha de inicio:</strong> ${data.fechaInicio}`,
      `<strong>Idioma:</strong> ${data.idioma}`,
      `<strong>Nivel:</strong> ${data.nivel}`,
      `<strong>Horario:</strong> ${data.horario}`,
      `<strong>Sala:</strong> ${data.sala}`
    ].join('<br>');
    content += buildInfoBox(courseInfo);

    const count = data.students.length;
    content += `<p><strong>Estudiantes inscritos (${count}):</strong></p>`;
    const listItems = data.students
      .map(function(s) {
        return `<li style="margin-bottom:4px;">${s.nombre} — <a href="mailto:${s.correo}" style="color:${COLORS.primary};">${s.correo}</a></li>`;
      })
      .join('');
    content += `<ul style="padding-left:20px; margin:0 0 16px;">${listItems}</ul>`;

    content += `<p>Cualquier consulta sobre la gestión del curso puede responder directamente a este correo.</p>`;

    return content;
  }
};

/**
 * SIELE Reservation Template
 * Sends individual reservation codes and step-by-step booking instructions
 * for the SIELE international Spanish exam.
 *
 * configKeys:
 *   fecha_examen  — exam date shown in subject and body (e.g. "viernes 21 de noviembre")
 *   hora_examen   — exam time (e.g. "12:30 h")
 *   fecha_limite  — registration deadline date (e.g. "martes 18")
 *   hora_limite   — registration deadline time (e.g. "11:59 PM")
 */
const sieleReservationTemplate = {
  id: 'siele_reservation',
  name: 'Reserva SIELE',
  description: 'Instrucciones de reserva de examen SIELE con código individual por candidato. Columnas requeridas: nombre, correo, codigo.',
  requiredHeaders: ['nombre', 'correo', 'codigo'],
  configKeys: ['fecha_examen', 'hora_examen', 'fecha_limite', 'hora_limite'],
  senderName: 'Centro de Español LE — DGAI PUCV',
  statusColumn: 'Estado',
  headerTitle: 'RESERVA EXAMEN SIELE',
  footerLines: ['Centro de Español Lengua Extranjera', 'Dirección General de Asuntos Internacionales', 'PUCV'],

  defaults: {
    fechaExamen: 'por confirmar',
    horaExamen: 'por confirmar',
    fechaLimite: 'por confirmar',
    horaLimite: '11:59 PM',
    sieleUrl: 'https://siele.org/aulas-vinculadas'
  },

  processRow: function(row, headers, rowIndex, extraData) {
    const nombre = requiredCell(row, headers['nombre'], 'Nombre', rowIndex);
    const correo = requiredCell(row, headers['correo'], 'Correo', rowIndex);
    const codigo = requiredCell(row, headers['codigo'], 'Código', rowIndex);

    const extras = extraData ? extraData.configExtras : {};

    return {
      nombre, correo, codigo,
      firstName: extractFirstName(nombre, 'candidato/a'),
      fechaExamen: extras.fecha_examen || this.defaults.fechaExamen,
      horaExamen:  extras.hora_examen  || this.defaults.horaExamen,
      fechaLimite: extras.fecha_limite || this.defaults.fechaLimite,
      horaLimite:  extras.hora_limite  || this.defaults.horaLimite
    };
  },

  buildHtml: function(data) {
    const sieleUrl = this.defaults.sieleUrl;
    const greeting = data.nombre ? `Hola, <strong>${data.firstName}</strong>:` : 'Hola:';

    let content = `<p>${greeting}</p>`;
    content += `<p>Le envío el procedimiento para reservar su <strong>SIELE</strong> del <strong>${data.fechaExamen}</strong> a las <strong>${data.horaExamen}</strong>.</p>`;

    content += buildWarningBox(
      `POR FAVOR, HAGA ESTE PROCEDIMIENTO ANTES DE LAS <strong>${data.horaLimite} DEL ${data.fechaLimite}</strong> para que no se bloquee la agenda.`
    );

    content += `<ol>
      <li>Ir a la página web: <a href="${sieleUrl}">${sieleUrl}</a></li>
      <li>Ingresar en la casilla <strong>"código"</strong> lo siguiente: <strong>${data.codigo}</strong></li>
      <li>Ingresar con su cuenta de candidato SIELE. Si es la primera vez, cree su cuenta con su correo personal. Si ya tiene cuenta, úsela tal como está: <strong>NO CREE UNA NUEVA</strong>. Si no recuerda sus credenciales, solicite ayuda en la misma página de SIELE.</li>
      <li>Aparecerá la fecha y hora del examen. Seleccione la que corresponda a su calendario.</li>
      <li>La inscripción estará hecha.</li>
      <li><strong>Importante:</strong> al registrarse, tome nota de su <strong>usuario</strong> y <strong>contraseña</strong> de SIELE para tenerlos disponibles el día de la prueba.</li>
    </ol>`;

    content += buildButton('Reservar SIELE', sieleUrl);

    content += buildInfoBox('El día del examen, por favor llegue a la oficina con 10 minutos de anticipación y traiga su clave de candidato SIELE. Si tiene algún problema con el procedimiento, avísenos.');

    content += `<p>Quedo atenta.</p>`;

    return content;
  }
};

// Register the templates
registerTemplate(certificateTemplate);
registerTemplate(confirmationTemplate);
registerTemplate(paymentReminderTemplate);
registerTemplate(placementTestTemplate);
registerTemplate(placementFollowupTemplate);
registerTemplate(codeDeliveryTemplate);
registerTemplate(reportDeliveryTemplate);
registerTemplate(surveyTemplate);
registerTemplate(surveyReminderTemplate);
registerTemplate(classStartStudentsTemplate);
registerTemplate(classStartProfessorTemplate);
registerTemplate(sieleReservationTemplate);

/**
 * Tests for _makeCourseKey normalization.
 */
function testMakeCourseKey() {
  const k1 = _makeCourseKey('Inglés', 'A2', 'L-J 8-9');
  const k2 = _makeCourseKey(' Inglés ', ' A2 ', ' L-J 8-9 ');
  const k3 = _makeCourseKey('INGLÉS', 'a2', 'l-j 8-9');
  if (k1 !== k2) throw new Error('FAIL: spaces not normalized — k1: ' + k1 + ' k2: ' + k2);
  if (k1 !== k3) throw new Error('FAIL: case not normalized — k1: ' + k1 + ' k3: ' + k3);
  Logger.log('PASS: _makeCourseKey normalizes correctly — key: ' + k1);
  Logger.log('ALL TESTS PASSED: testMakeCourseKey');
}

/**
 * Tests for classStartProfessorTemplate.prepareExtraData and processRow.
 */
function testClassStartProfessorTemplate() {
  const headers = {
    nombre: 0, correo: 1, idioma: 2, nivel: 3,
    horario: 4, sala: 5, nombre_profesor: 6, correo_profesor: 7, es_profesor: 8, fecha_inicio: 9
  };

  const rows = [
    ['Ana García',   'ana@test.com',   'Inglés', 'A2', 'L-J 8-9', 'E101', 'Prof. Smith', 'smith@pucv.cl', 0, '2026-10-27'],
    ['Bob Torres',   'bob@test.com',   'Inglés', 'A2', 'L-J 8-9', 'E101', 'Prof. Smith', 'smith@pucv.cl', 0, '2026-10-27'],
    ['Prof. Smith',  'smith@pucv.cl',  'Inglés', 'A2', 'L-J 8-9', 'E101', 'Prof. Smith', 'smith@pucv.cl', 1, '2026-10-27'],
    ['Carmen López', 'carmen@test.com','Alemán',  'B1', 'V 10-12', 'F202', 'Prof. Braun', 'braun@pucv.cl', 0, '2026-10-27'],
    ['Prof. Braun',  'braun@pucv.cl',  'Alemán',  'B1', 'V 10-12', 'F202', 'Prof. Braun', 'braun@pucv.cl', 1, '2026-10-27'],
  ];

  const extraData = { configExtras: {} };
  classStartProfessorTemplate.prepareExtraData(rows, headers, extraData);

  // Test 1: courseGroups has two entries (one per course)
  const groups = extraData.courseGroups;
  const keys = Object.keys(groups);
  if (keys.length !== 2) throw new Error('FAIL test 1: expected 2 course groups, got ' + keys.length);
  Logger.log('PASS test 1: two course groups built');

  // Test 2: Inglés/A2 group has 2 students
  const englishKey = _makeCourseKey('Inglés', 'A2', 'L-J 8-9');
  if (!groups[englishKey]) throw new Error('FAIL test 2: missing key ' + englishKey);
  if (groups[englishKey].length !== 2) throw new Error('FAIL test 2: expected 2 students, got ' + groups[englishKey].length);
  Logger.log('PASS test 2: Inglés A2 group has 2 students');

  // Test 3: student rows return null for the professor template
  if (classStartProfessorTemplate.processRow(rows[0], headers, 2, extraData).skip !== true) {
    throw new Error('FAIL test 3: student row should return null');
  }
  Logger.log('PASS test 3: student row skipped by professor template');

  // Test 3b: professor row with string "1" is also processed (not skipped) by the professor template
  const profRowStr = ['Prof. Smith', 'smith@pucv.cl', 'Inglés', 'A2', 'L-J 8-9', 'E101', 'Prof. Smith', 'smith@pucv.cl', '1', '2026-10-27'];
  const profDataStr = classStartProfessorTemplate.processRow(profRowStr, headers, 5, extraData);
  if (profDataStr.skip) throw new Error('FAIL test 3b: professor row with string "1" should NOT return null');
  Logger.log('PASS test 3b: professor row with string "1" is correctly identified as professor');

  // Test 4: professor row returns data with correct student list
  const profData = classStartProfessorTemplate.processRow(rows[2], headers, 4, extraData);
  if (profData.skip) throw new Error('FAIL test 4: professor row should return data');
  if (profData.students.length !== 2) throw new Error('FAIL test 4: expected 2 students, got ' + profData.students.length);
  if (profData.idioma !== 'Inglés') throw new Error('FAIL test 4: wrong idioma — got: ' + profData.idioma);
  Logger.log('PASS test 4: professor row returns data with 2-student list');

  // Test 5: professor whose course key does not match any student rows returns null.
  // Setup: two students for Inglés/A2, one professor for a completely different course.
  // This proves the lookup is isolated by course key, not just the empty-map case.
  const rowsIsolated = [
    ['Ana García', 'ana@test.com', 'Inglés', 'A2', 'L-J 8-9', 'E101', 'Prof. Smith', 'smith@pucv.cl', 0, '2026-10-27'],
    ['Bob Torres', 'bob@test.com', 'Inglés', 'A2', 'L-J 8-9', 'E101', 'Prof. Smith', 'smith@pucv.cl', 0, '2026-10-27'],
    ['Prof. Solo',  'solo@pucv.cl', 'Japonés', 'N1', 'S 9-11', 'G303', 'Prof. Solo',  'solo@pucv.cl',  1, '2026-10-27'],
  ];
  const extraDataIsolated = { configExtras: {} };
  classStartProfessorTemplate.prepareExtraData(rowsIsolated, headers, extraDataIsolated);
  const soloResult = classStartProfessorTemplate.processRow(rowsIsolated[2], headers, 4, extraDataIsolated);
  if (!soloResult.skip) throw new Error('FAIL test 5: professor with no matching students should return null');
  Logger.log('PASS test 5: professor with no matching students returns null (key isolation verified)');

  Logger.log('ALL TESTS PASSED: testClassStartProfessorTemplate');
}

/**
 * Tests the error-throw paths in certificateTemplate.processRow and
 * reportDeliveryTemplate.processRow (Bug #1 regression guard).
 *
 * These tests verify that sharing failures and missing-directory entries
 * throw an Error (so the real message reaches the status column) rather
 * than returning a truthy { error } object that silently propagates to
 * sendEmail with to: undefined.
 *
 * Run from the GAS editor and check the Execution Log.
 */
function testProcessRowErrorPaths() {
  // --- certificateTemplate: shareFileAsViewer failure ---
  // Stub shareFileAsViewer to simulate a Drive API failure.
  const origShare = this.shareFileAsViewer;
  let certThrew = false;
  let certMessage = '';
  try {
    // Temporarily override shareFileAsViewer in the global scope.
    // In GAS (V8) function declarations are hoisted; we reassign via globalThis.
    globalThis._origShareFileAsViewer = shareFileAsViewer;
    globalThis.shareFileAsViewer = function() {
      return { success: false, error: 'Drive API error simulado' };
    };

    const certHeaders = { nombre: 0, correo: 1, enlace: 2 };
    const certRow = ['Ana García', 'ana@test.com', 'https://drive.google.com/file/d/FAKE_FILE_ID_123456789012/view'];
    const certData = certificateTemplate.processRow(certRow, certHeaders, 2, {});
    certificateTemplate.beforeSend(certData);
  } catch (e) {
    certThrew = true;
    certMessage = e.message;
  } finally {
    globalThis.shareFileAsViewer = globalThis._origShareFileAsViewer;
    delete globalThis._origShareFileAsViewer;
  }

  if (!certThrew) throw new Error('FAIL cert test: beforeSend should throw when shareFileAsViewer fails');
  if (!certMessage.includes('No se pudo compartir')) {
    throw new Error('FAIL cert test: error message should mention "No se pudo compartir", got: ' + certMessage);
  }
  Logger.log('PASS cert test: certificateTemplate.processRow throws on share failure — message: ' + certMessage);

  // --- reportDeliveryTemplate: professor not found in directory ---
  let reportThrew = false;
  let reportMessage = '';
  try {
    const repHeaders = { profesor: 0, curso: 1, doc_id: 2, url_informe: 3 };
    const repRow = ['Profesor Inexistente', 'Curso X', 'DOC123', 'https://drive.google.com/file/d/DOC123/view'];
    // Pass empty directoryRows so the lookup always fails.
    const extraData = { directoryRows: [], dirHeaders: { nombre: 0, correo: 1, cc: 2 } };
    reportDeliveryTemplate.processRow(repRow, repHeaders, 2, extraData);
  } catch (e) {
    reportThrew = true;
    reportMessage = e.message;
  }

  if (!reportThrew) throw new Error('FAIL report test: processRow should throw when professor not found');
  if (!reportMessage.includes('Profesor no encontrado en Directorio')) {
    throw new Error('FAIL report test: error message should mention "Profesor no encontrado", got: ' + reportMessage);
  }
  Logger.log('PASS report test: reportDeliveryTemplate.processRow throws on missing professor — message: ' + reportMessage);

  Logger.log('ALL TESTS PASSED: testProcessRowErrorPaths');
}
