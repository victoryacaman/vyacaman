# Validación del sistema con el negocio

Realizar después de desplegar la versión revisada. Las pruebas automáticas y los ensayos SQL no sustituyen esta revisión durante una jornada real.

| Orden | Qué revisar | Resultado esperado |
|---|---|---|
| 1 | En Personal, revisar fechas oficiales de ingreso y último día de las personas inactivas. Usar documentos o confirmación del responsable. | No se deducen fechas a partir de la última marcación. Las fechas pendientes siguen como avisos; no se confirma una quincena incompleta. |
| 2 | Un empleado registra su entrada real desde su teléfono, con Wi-Fi o datos móviles. | Recibe confirmación del servidor y la misma hora aparece en Control diario. El PIN se borra del campo después de la confirmación. |
| 3 | En una marcación real, comprobar que tocar repetidamente no crea entradas o salidas distintas. | Se conserva la primera hora registrada; los botones permanecen bloqueados mientras se procesa una solicitud. No se generan marcas ficticias para probar. |
| 4 | Sin conexión, intentar una acción; después reconectar y consultar el estado. | No se anuncia un registro exitoso sin respuesta del servidor. No hay una cola de marcaciones ni envío automático posterior. Consultar el estado antes de repetir una acción cuyo resultado sea incierto. |
| 5 | El empleado registra su salida real. Si hay horas extra reales, revisar ese caso. | La salida coincide en el panel. Se conserva la regla configurada: una hora extra fija cuando la salida supera en más de cuatro horas la hora programada, con las exclusiones aprobadas. Si no ocurrió ese caso, dejar esta comprobación pendiente; no inventar horas extra. |
| 6 | Si existe una incidencia real sin salida, revisar la corrección autorizada del día. | La marcación original se conserva. No se inventa una hora de salida. El día manual aprobado resuelve solo el aviso correspondiente. |
| 7 | Revisar una quincena completa y comparar cada empleado con el cálculo habitual del negocio. | Días pagables y tarifas vigentes coinciden, incluyendo los fines de semana/feriados configurados dentro de su vigencia laboral. Base más horas extra menos la deducción acordada por quincena coincide con el reporte. La deducción es el monto periódico, no el saldo total del préstamo. |
| 8 | Exportar CSV y planilla antes de confirmar. | Los montos coinciden con el panel. Ambos indican BORRADOR y muestran los avisos pendientes; el documento no se presenta como una orden de pago final. |
| 9 | El gerente autorizado confirma y cierra solamente después de resolver avisos y revisar los montos. | El sistema guarda una copia fija con fecha y referencia. Exportar después muestra QUINCENA CONFIRMADA. Esta acción no transfiere dinero. |
| 10 | Volver a abrir la quincena confirmada. | Conserva los mismos importes y empleados aunque después cambie el estado del personal. Las correcciones posteriores requieren un ajuste separado. |

El paso de confirmación y la revisión de importes corresponden al gerente del negocio. Durante el despliegue no se deben usar empleados reales para crear marcaciones o aprobaciones de prueba. Si una comprobación real falla, conservar el caso para revisión y no dar el ciclo por validado.
