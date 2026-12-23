/* Antigravity Atelier - Live Host UI Translator (Zero Deps, React-Safe, Reversible) */
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
  if (!G) return;
  if (
    G.document &&
    ((typeof G.document.getElementById === 'function' && G.document.getElementById('atelier-app')) ||
      /\bconfig studio\b/i.test(String(G.document.title || '')))
  ) return;
  if (G.__AG_ATELIER_HOST_I18N__ && typeof G.__AG_ATELIER_HOST_I18N__.destroy === 'function') {
    G.__AG_ATELIER_HOST_I18N__.destroy();
  }
  const SUPPORTED_LANGUAGES = Object.freeze(['en', 'vi', 'zh', 'es', 'fr', 'hi']);
  const LANG_INDEX = { vi: 0, zh: 1, es: 2, fr: 3, hi: 4 };
  const EXACT_ROWS = `
Workspace|Không gian làm việc|工作区|Espacio de trabajo|Espace de travail|वर्कस्पेस
View|Hiển thị|视图|Ver|Affichage|दृश्य
Window|Cửa sổ|窗口|Ventana|Fenêtre|विंडो
About Antigravity|Giới thiệu Antigravity|关于 Antigravity|Acerca de Antigravity|À propos d’Antigravity|Antigravity के बारे में
Check for Updates|Kiểm tra cập nhật|检查更新|Buscar actualizaciones|Rechercher des mises à jour|अपडेट जांचें
Preferences|Tùy chọn|偏好设置|Preferencias|Préférences|प्राथमिकताएँ
Quit|Thoát|退出|Salir|Quitter|बाहर निकलें
Quit Antigravity|Thoát Antigravity|退出 Antigravity|Salir de Antigravity|Quitter Antigravity|Antigravity बंद करें
New Window|Cửa sổ mới|新建窗口|Nueva ventana|Nouvelle fenêtre|नई विंडो
Open Folder|Mở thư mục|打开文件夹|Abrir carpeta|Ouvrir un dossier|फ़ोल्डर खोलें
Open Workspace|Mở không gian làm việc|打开工作区|Abrir espacio de trabajo|Ouvrir l’espace de travail|वर्कस्पेस खोलें
Close Window|Đóng cửa sổ|关闭窗口|Cerrar ventana|Fermer la fenêtre|विंडो बंद करें
Undo|Hoàn tác|撤销|Deshacer|Annuler|पूर्ववत करें
Redo|Làm lại|重做|Rehacer|Rétablir|फिर से करें
Cut|Cắt|剪切|Cortar|Couper|कट
Paste|Dán|粘贴|Pegar|Coller|पेस्ट
Find|Tìm kiếm|查找|Buscar|Rechercher|खोजें
Replace|Thay thế|替换|Reemplazar|Remplacer|बदलें
Command Palette|Bảng lệnh|命令面板|Paleta de comandos|Palette de commandes|कमांड पैलेट
Developer Tools|Công cụ nhà phát triển|开发者工具|Herramientas de desarrollo|Outils de développement|डेवलपर टूल
Reload Window|Tải lại cửa sổ|重新加载窗口|Recargar ventana|Recharger la fenêtre|विंडो रीलोड करें
Maximize Pane|Phóng to khung|最大化面板|Maximizar panel|Agrandir le volet|पैन बड़ा करें
Sidebar|Thanh bên|侧边栏|Barra lateral|Barre latérale|साइडबार
New Conversation|Cuộc trò chuyện mới|新对话|Nueva conversación|Nouvelle conversation|नई बातचीत
New Conversation in Project|Cuộc trò chuyện mới trong dự án|在项目中新建对话|Nueva conversación en el proyecto|Nouvelle conversation dans le projet|प्रोजेक्ट में नई बातचीत
Automations|Tự động hóa|自动化|Automatizaciones|Automatisations|ऑटोमेशन
Customizations|Tùy chỉnh|自定义|Personalizaciones|Personnalisations|कस्टमाइज़ेशन
Projects|Dự án|项目|Proyectos|Projets|प्रोजेक्ट्स
Conversations|Cuộc trò chuyện|对话|Conversaciones|Conversations|बातचीत
Settings|Cài đặt|设置|Configuración|Paramètres|सेटिंग्स
Search|Tìm kiếm|搜索|Buscar|Rechercher|खोजें
Search Conversations|Tìm cuộc trò chuyện|搜索对话|Buscar conversaciones|Rechercher des conversations|बातचीत खोजें
Create New Project|Tạo dự án mới|创建新项目|Crear nuevo proyecto|Créer un projet|नया प्रोजेक्ट बनाएँ
Display Options|Tùy chọn hiển thị|显示选项|Opciones de visualización|Options d’affichage|डिस्प्ले विकल्प
Archive conversation|Lưu trữ cuộc trò chuyện|归档对话|Archivar conversación|Archiver la conversation|बातचीत संग्रहित करें
Unarchive conversation|Bỏ lưu trữ cuộc trò chuyện|取消归档对话|Desarchivar conversación|Désarchiver la conversation|संग्रह से हटाएँ
Archive|Lưu trữ|归档|Archivar|Archiver|संग्रहित करें
Pin conversation|Ghim cuộc trò chuyện|置顶对话|Fijar conversación|Épingler la conversation|बातचीत पिन करें
Unpin conversation|Bỏ ghim cuộc trò chuyện|取消置顶对话|Desfijar conversación|Désépingler la conversation|बातचीत अनपिन करें
Pin|Ghim|置顶|Fijar|Épingler|पिन करें
Unpin|Bỏ ghim|取消置顶|Desfijar|Désépingler|अनपिन करें
More options|Thêm tùy chọn|更多选项|Más opciones|Plus d’options|अधिक विकल्प
More actions|Thêm thao tác|更多操作|Más acciones|Plus d’actions|अधिक क्रियाएँ
Project options|Tùy chọn dự án|项目选项|Opciones del proyecto|Options du projet|प्रोजेक्ट विकल्प
Rename|Đổi tên|重命名|Renombrar|Renommer|नाम बदलें
Delete conversation|Xóa cuộc trò chuyện|删除对话|Eliminar conversación|Supprimer la conversation|बातचीत हटाएँ
No results found|Không tìm thấy kết quả|未找到结果|No se encontraron resultados|Aucun résultat trouvé|कोई परिणाम नहीं मिला
Good to see you. What's next?|Rất vui được gặp lại bạn. Tiếp theo là gì?|很高兴见到你。接下来做什么？|Qué bueno verte. ¿Qué sigue?|Ravi de vous revoir. Quelle est la suite ?|आपसे मिलकर अच्छा लगा। आगे क्या करें?
Hey, what should we build today?|Chào bạn, hôm nay chúng ta cùng xây dựng gì nào?|嗨，今天我们一起构建什么？|Hola, ¿qué construimos hoy?|Salut, que construisons-nous aujourd’hui ?|नमस्ते, आज हम क्या बनाएँ?
What should we build today?|Hôm nay chúng ta cùng xây dựng gì nào?|今天我们一起构建什么？|¿Qué construimos hoy?|Que construisons-nous aujourd’hui ?|आज हम क्या बनाएँ?
How can I help you today?|Hôm nay tôi có thể giúp gì cho bạn?|今天我能帮你做些什么？|¿En qué puedo ayudarte hoy?|Comment puis-je vous aider aujourd’hui ?|आज मैं आपकी क्या मदद कर सकता हूँ?
This Computer|Máy tính này|此电脑|Este equipo|Cet ordinateur|यह कंप्यूटर
Local Checkout|Bản cục bộ|本地检出|Copia local|Copie locale|स्थानीय चेकआउट
Select Environment|Chọn môi trường|选择环境|Seleccionar entorno|Sélectionner l’environnement|परिवेश चुनें
Select Project|Chọn dự án|选择项目|Seleccionar proyecto|Sélectionner un projet|प्रोजेक्ट चुनें
Select Branch|Chọn nhánh|选择分支|Seleccionar rama|Sélectionner une branche|ब्रांच चुनें
Ask anything, @ to mention, / for actions|Hỏi bất cứ điều gì, @ để nhắc đến, / để chọn lệnh|随便问点什么，@ 提及内容，/ 触发操作|Pregunta lo que quieras, @ para mencionar, / para acciones|Demandez n’importe quoi, @ pour mentionner, / pour les actions|कुछ भी पूछें, उल्लेख के लिए @, क्रियाओं के लिए /
Ask anything...|Hỏi bất cứ điều gì...|随便问点什么...|Pregunta lo que quieras...|Demandez n’importe quoi...|कुछ भी पूछें...
Ask a follow-up...|Hỏi tiếp...|继续追问...|Haz una pregunta adicional...|Posez une question de suivi...|आगे पूछें...
Message input|Ô nhập tin nhắn|消息输入框|Entrada de mensaje|Champ de message|संदेश इनपुट
Typeahead menu|Menu gợi ý|输入联想菜单|Menú de sugerencias|Menu de suggestions|सुझाव मेनू
Extra High|Rất cao|超高|Muy alto|Très élevé|अति उच्च
Extra|Rất cao|超高|Extra|Extra|अतिरिक्त
High|Cao|高|Alto|Élevé|उच्च
Medium|Trung bình|中|Medio|Moyen|मध्यम
Low|Thấp|低|Bajo|Faible|निम्न
Request Review|Yêu cầu duyệt|请求审查|Solicitar revisión|Demander validation|समीक्षा का अनुरोध करें
Turbo|Siêu tốc|极速|Modo Turbo|Mode Turbo|टर्बो
Planning|Lập kế hoạch|规划|Planificación|Planification|योजना
Fast|Nhanh|快速|Rápido|Rapide|तेज़
Send|Gửi|发送|Enviar|Envoyer|भेजें
Stop|Dừng|停止|Detener|Arrêter|रोकें
Stop generating|Dừng tạo phản hồi|停止生成|Detener generación|Arrêter la génération|जनरेट करना रोकें
Review|Xem xét|审查|Revisar|Examiner|समीक्षा करें
Accept|Chấp nhận|接受|Aceptar|Accepter|स्वीकार करें
Reject|Từ chối|拒绝|Rechazar|Refuser|अस्वीकार करें
Accept all|Chấp nhận tất cả|全部接受|Aceptar todo|Tout accepter|सभी स्वीकार करें
Reject all|Từ chối tất cả|全部拒绝|Rechazar todo|Tout refuser|सभी अस्वीकार करें
Allow|Cho phép|允许|Permitir|Autoriser|अनुमति दें
Deny|Từ chối|拒绝|Denegar|Refuser|अस्वीकार करें
Allow once|Cho phép một lần|仅允许一次|Permitir una vez|Autoriser une fois|एक बार अनुमति दें
Always allow|Luôn cho phép|始终允许|Permitir siempre|Toujours autoriser|हमेशा अनुमति दें
Retry|Thử lại|重试|Reintentar|Réessayer|पुनः प्रयास करें
Continue|Tiếp tục|继续|Continuar|Continuer|जारी रखें
Attach|Đính kèm|附加|Adjuntar|Joindre|संलग्न करें
Add context|Thêm ngữ cảnh|添加上下文|Añadir contexto|Ajouter du contexte|संदर्भ जोड़ें
Voice|Giọng nói|语音|Voz|Voix|आवाज़
Start Voice mode|Bật chế độ giọng nói|开启语音模式|Iniciar modo de voz|Démarrer le mode vocal|वॉइस मोड शुरू करें
Stop Voice mode|Tắt chế độ giọng nói|关闭语音模式|Detener modo de voz|Arrêter le mode vocal|वॉइस मोड रोकें
Record voice memo|Ghi âm giọng nói|录制语音备忘录|Grabar nota de voz|Enregistrer un mémo vocal|वॉइस मेमो रिकॉर्ड करें
Model|Mô hình|模型|Modelo|Modèle|मॉडल
Models|Mô hình|模型|Modelos|Modèles|मॉडल
Select model|Chọn mô hình|选择模型|Seleccionar modelo|Sélectionner un modèle|मॉडल चुनें
Reasoning Effort|Mức độ suy luận|推理强度|Esfuerzo de razonamiento|Effort de raisonnement|तर्क प्रयास
Orchestrator|Bộ điều phối|编排器|Orquestador|Orchestrateur|ऑर्केस्ट्रेटर
Permissions|Quyền hạn|权限|Permisos|Autorisations|अनुमतियाँ
View Usage|Xem mức sử dụng|查看用量|Ver uso|Voir l’utilisation|उपयोग देखें
Usage|Mức sử dụng|用量|Uso|Utilisation|उपयोग
Quota|Hạn mức|配额|Cuota|Quota|कोटा
Context|Ngữ cảnh|上下文|Contexto|Contexte|संदर्भ
Conversation Log|Nhật ký cuộc trò chuyện|对话日志|Registro de conversación|Journal de conversation|बातचीत लॉग
Conversation turns|Các lượt trò chuyện|对话轮次|Turnos de conversación|Tours de conversation|बातचीत के चरण
You said|Bạn đã nói|你说|Dijiste|Vous avez dit|आपने कहा
Agent said|Tác tử đã nói|智能体说|El agente dijo|L’agent a dit|एजेंट ने कहा
Load older messages|Tải tin nhắn cũ hơn|加载更早的消息|Cargar mensajes anteriores|Charger les messages précédents|पुराने संदेश लोड करें
Scroll to Bottom|Cuộn xuống cuối|滚动到底部|Ir al final|Défiler vers le bas|नीचे स्क्रॉल करें
Copy|Sao chép|复制|Copiar|Copier|कॉपी करें
Copied|Đã sao chép|已复制|Copiado|Copié|कॉपी हो गया
Copy code|Sao chép mã|复制代码|Copiar código|Copier le code|कोड कॉपी करें
At mention code block|Nhắc đến khối mã này|引用此代码块|Mencionar bloque de código|Mentionner ce bloc de code|कोड ब्लॉक का उल्लेख करें
Response actions|Thao tác phản hồi|回复操作|Acciones de respuesta|Actions de réponse|प्रतिक्रिया क्रियाएँ
Undo to this point|Hoàn tác về điểm này|撤销到此处|Deshacer hasta este punto|Revenir à ce point|इस बिंदु तक पूर्ववत करें
Good response|Phản hồi tốt|满意的回复|Buena respuesta|Bonne réponse|अच्छी प्रतिक्रिया
Bad response|Phản hồi chưa tốt|不满意的回复|Mala respuesta|Mauvaise réponse|खराब प्रतिक्रिया
Regenerate|Tạo lại|重新生成|Regenerar|Régénérer|पुनः जनरेट करें
Show more|Xem thêm|显示更多|Mostrar más|Afficher plus|और दिखाएँ
Show less|Thu gọn|收起|Mostrar menos|Afficher moins|कम दिखाएँ
Show plan|Xem kế hoạch|显示计划|Mostrar plan|Afficher le plan|योजना दिखाएँ
Hide plan|Ẩn kế hoạch|隐藏计划|Ocultar plan|Masquer le plan|योजना छिपाएँ
Files|Tệp|文件|Archivos|Fichiers|फ़ाइलें
Terminal|Thiết bị đầu cuối|终端|Terminal|Terminal|टर्मिनल
Browser|Trình duyệt|浏览器|Navegador|Navigateur|ब्राउज़र
Changes|Thay đổi|更改|Cambios|Modifications|परिवर्तन
Changed files|Tệp đã thay đổi|已更改的文件|Archivos modificados|Fichiers modifiés|बदली गई फ़ाइलें
Diff|Khác biệt|差异|Diferencias|Différences|अंतर
Overview|Tổng quan|概览|Resumen|Aperçu|अवलोकन
Preview|Xem trước|预览|Vista previa|Aperçu|पूर्वावलोकन
Sidecar View|Khung phụ trợ|侧边视图|Vista lateral|Vue latérale|साइडकार दृश्य
Open the Swarm UI|Mở giao diện Swarm|打开 Swarm 界面|Abrir la interfaz Swarm|Ouvrir l’interface Swarm|Swarm UI खोलें
Thinking...|Đang suy nghĩ...|正在思考...|Pensando...|Réflexion...|सोच रहा है...
Working...|Đang xử lý...|正在处理...|Trabajando...|Traitement...|कार्य जारी है...
Running...|Đang chạy...|正在运行...|Ejecutando...|Exécution...|चल रहा है...
Loading...|Đang tải...|正在加载...|Cargando...|Chargement...|लोड हो रहा है...
Completed|Hoàn tất|已完成|Completado|Terminé|पूर्ण
Done|Xong|完成|Listo|Terminé|हो गया
Failed|Thất bại|失败|Error|Échec|विफल
Error|Lỗi|错误|Error|Erreur|त्रुटि
Warning|Cảnh báo|警告|Advertencia|Avertissement|चेतावनी
Cancelled|Đã hủy|已取消|Cancelado|Annulé|रद्द किया गया
just now|vừa xong|刚刚|ahora mismo|à l’instant|अभी
Marketplace|Cửa hàng tiện ích|应用市场|Tienda|Boutique|मार्केटप्लेस
Installed|Đã cài đặt|已安装|Instalado|Installé|इंस्टॉल किया गया
Search customizations|Tìm kiếm tùy chỉnh|搜索自定义项|Buscar personalizaciones|Rechercher des personnalisations|कस्टमाइज़ेशन खोजें
Search marketplace|Tìm kiếm trên cửa hàng|搜索应用市场|Buscar en la tienda|Rechercher dans la boutique|मार्केटप्लेस खोजें
Search settings|Tìm kiếm cài đặt|搜索设置|Buscar configuración|Rechercher des paramètres|सेटिंग्स खोजें
Add|Thêm|添加|Añadir|Ajouter|जोड़ें
Install|Cài đặt|安装|Instalar|Installer|इंस्टॉल करें
Uninstall|Gỡ cài đặt|卸载|Desinstalar|Désinstaller|अनइंस्टॉल करें
Update|Cập nhật|更新|Actualizar|Mettre à jour|अपडेट करें
Details|Chi tiết|详情|Detalles|Détails|विवरण
Remove|Gỡ bỏ|移除|Eliminar|Supprimer|हटाएँ
Enable|Bật|启用|Habilitar|Activer|सक्षम करें
Disable|Tắt|禁用|Deshabilitar|Désactiver|अक्षम करें
Enabled|Đang bật|已启用|Habilitado|Activé|सक्षम
Disabled|Đang tắt|已禁用|Deshabilitado|Désactivé|अक्षम
Create Automation|Tạo tự động hóa|创建自动化|Crear automatización|Créer une automatisation|ऑटोमेशन बनाएँ
Schedule|Lịch trình|计划|Programación|Planification|शेड्यूल
History|Lịch sử|历史记录|Historial|Historique|इतिहास
Appearance|Giao diện|外观|Apariencia|Apparence|रूप-रंग
Theme|Chủ đề|主题|Tema|Thème|थीम
Dark|Tối|深色|Oscuro|Sombre|डार्क
Light|Sáng|浅色|Claro|Clair|लाइट
System|Hệ thống|跟随系统|Sistema|Système|सिस्टम
General|Chung|通用|General|Général|सामान्य
Account|Tài khoản|账户|Cuenta|Compte|खाता
Keyboard Shortcuts|Phím tắt|键盘快捷键|Atajos de teclado|Raccourcis clavier|कीबोर्ड शॉर्टकट
Extensions|Tiện ích mở rộng|扩展|Extensiones|Extensions|एक्सटेंशन
Plugins|Plugin|插件|Complementos|Plugins|प्लगइन्स
Skills|Kỹ năng|技能|Habilidades|Compétences|स्किल्स
MCP Servers|Máy chủ MCP|MCP 服务器|Servidores MCP|Serveurs MCP|MCP सर्वर
Rules|Quy tắc|规则|Reglas|Règles|नियम
Workflows|Quy trình|工作流|Flujos de trabajo|Flux de travail|वर्कफ़्लो
Notifications|Thông báo|通知|Notificaciones|Notifications|सूचनाएँ
Privacy|Quyền riêng tư|隐私|Privacidad|Confidentialité|गोपनीयता
Language|Ngôn ngữ|语言|Idioma|Langue|भाषा
About|Giới thiệu|关于|Acerca de|À propos|परिचय
Cancel|Hủy|取消|Cancelar|Annuler|रद्द करें
Confirm|Xác nhận|确认|Confirmar|Confirmer|पुष्टि करें
Apply|Áp dụng|应用|Aplicar|Appliquer|लागू करें
Reset|Đặt lại|重置|Restablecer|Réinitialiser|रीसेट करें
Save|Lưu|保存|Guardar|Enregistrer|सहेजें
Delete|Xóa|删除|Eliminar|Supprimer|हटाएँ
Clear|Xóa sạch|清除|Limpiar|Effacer|साफ़ करें
Close|Đóng|关闭|Cerrar|Fermer|बंद करें
Open|Mở|打开|Abrir|Ouvrir|खोलें
Back|Quay lại|返回|Atrás|Retour|पीछे
Go Back|Quay lại|后退|Volver|Précédent|पीछे जाएँ
Forward|Tiến tới|前进|Adelante|Suivant|आगे
Go Forward|Tiến tới|前进|Avanzar|Suivant|आगे जाएँ
Refresh|Làm mới|刷新|Actualizar|Actualiser|रिफ्रेश करें
Reload|Tải lại|重新加载|Recargar|Recharger|रीलोड करें
Toggle Sidebar|Bật/tắt thanh bên|切换侧边栏|Alternar barra lateral|Afficher/masquer la barre latérale|साइडबार टॉगल करें
Toggle Side Panel|Bật/tắt bảng bên|切换侧面板|Alternar panel lateral|Afficher/masquer le panneau latéral|साइड पैनल टॉगल करें
Toggle Overview Panel|Bật/tắt bảng tổng quan|切换概览面板|Alternar panel de resumen|Afficher/masquer le panneau d’aperçu|अवलोकन पैनल टॉगल करें
New Tab|Thẻ mới|新建标签页|Nueva pestaña|Nouvel onglet|नया टैब
Close Tab|Đóng thẻ|关闭标签页|Cerrar pestaña|Fermer l’onglet|टैब बंद करें
Filter|Lọc|筛选|Filtrar|Filtrer|फ़िल्टर
Sort|Sắp xếp|排序|Ordenar|Trier|क्रमबद्ध करें
Pinned|Đã ghim|已置顶|Fijados|Épinglés|पिन किए गए
Customize Sidebar|Tùy chỉnh thanh bên|自定义侧边栏|Personalizar barra lateral|Personnaliser la barre latérale|साइडबार कस्टमाइज़ करें
Scroll to Top|Cuộn lên đầu|滚动到顶部|Ir arriba|Défiler vers le haut|शीर्ष पर स्क्रॉल करें
Mute Tab|Tắt tiếng thẻ|静音标签页|Silenciar pestaña|Couper l’onglet|टैब म्यूट करें
Add to Chat|Thêm vào chat|添加到对话|Añadir al chat|Ajouter au chat|चैट में जोड़ें
Fork Conversation|Tách hội thoại|分支对话|Bifurcar chat|Dupliquer|बातचीत फ़ोर्क करें
Needs review|Cần duyệt|需要审核|Revisar|À vérifier|समीक्षा आवश्यक
API Keys|Khóa API|API 密钥|Claves API|Clés API|API कुंजियाँ
Run now|Chạy ngay|立即运行|Ejecutar|Lancer|अभी चलाएँ
`.trim().split('\n');

  const EXACT_MAP = new Map();
  const EXACT_CI_MAP = new Map();
  for (let i = 0; i < EXACT_ROWS.length; i++) {
    const p = EXACT_ROWS[i].split('|');
    if (p.length !== 6) continue;
    const tuple = p.slice(1);
    EXACT_MAP.set(p[0], tuple);
    if (p[0].indexOf(' ') !== -1) EXACT_CI_MAP.set(p[0].toLowerCase(), tuple);
  }

  const MODEL_GUARD_RE =
    /\b(?:gemini|gemma|imagen|veo|lyria|claude|opus|sonnet|haiku|anthropic|gpt(?:-[a-z0-9.]+)?|openai|chatgpt|codex|deepseek|qwen|llama|grok|mistral|codestral|devstral|mixtral)\b/i;
  const PATH_OR_URL_RE =
    /^(?:https?:\/\/|file:\/\/|plugin:\/\/|vscode-file:\/\/|[a-zA-Z]:\\|\/(?:Users|home|var|etc|tmp|opt)\b|\.\.?\/)/;

  // Parameterized UI templates: [regex, [vi, zh, es, fr, hi], allowModelName?]
  const TEMPLATES = [
    [/^Good to see you,\s+(.+?)\.\s+What's next\?$/, ['Rất vui được gặp lại bạn, $1. Tiếp theo là gì?', '很高兴见到你，$1。接下来做什么？', 'Qué bueno verte, $1. ¿Qué sigue?', 'Ravi de vous revoir, $1. Quelle est la suite ?', 'आपसे मिलकर अच्छा लगा, $1। आगे क्या करें?']],
    [/^Good to see you,\s+(.+?)[.!]?$/, ['Rất vui được gặp lại bạn, $1', '很高兴见到你，$1', 'Qué bueno verte, $1', 'Ravi de vous revoir, $1', 'आपसे मिलकर अच्छा लगा, $1']],
    [/^Hey\s+(.+?),\s+what should we build today\?$/i, ['Chào $1, hôm nay chúng ta cùng xây dựng gì nào?', '嗨 $1，今天我们一起构建什么？', 'Hola $1, ¿qué construimos hoy?', 'Salut $1, que construisons-nous aujourd’hui ?', 'नमस्ते $1, आज हम क्या बनाएँ?']],
    [/^Hey\s+(.+?),\s+what's next\?$/i, ['Chào $1, tiếp theo là gì nào?', '嗨 $1，接下来做什么？', 'Hola $1, ¿qué sigue?', 'Salut $1, quelle est la suite ?', 'नमस्ते $1, आगे क्या करें?']],
    [/^Welcome back,\s+(.+?)[.!]?$/, ['Chào mừng trở lại, $1', '欢迎回来，$1', 'Bienvenido de nuevo, $1', 'Bon retour, $1', 'वापसी पर स्वागत है, $1']],
    [/^Thought for\s+(.+)$/, ['Đã suy nghĩ trong $1', '已思考 $1', 'Pensó durante $1', 'A réfléchi pendant $1', '$1 तक सोचा']],
    [/^Worked for\s+(.+)$/, ['Đã làm việc trong $1', '已工作 $1', 'Trabajó durante $1', 'A travaillé pendant $1', '$1 तक काम किया']],
    [/^(\d+)\/(\d+)\s+steps\.\s+Show plan$/, ['$1/$2 bước. Xem kế hoạch', '$1/$2 步。显示计划', '$1/$2 pasos. Mostrar plan', '$1/$2 étapes. Afficher le plan', '$1/$2 चरण। योजना दिखाएँ']],
    [/^(\d+)\/(\d+)\s+steps?$/, ['$1/$2 bước', '$1/$2 步', '$1/$2 pasos', '$1/$2 étapes', '$1/$2 चरण']],
    [/^(\d+)\s+files?\s+changed$/, ['$1 tệp đã thay đổi', '$1 个文件已更改', '$1 archivos modificados', '$1 fichiers modifiés', '$1 फ़ाइलें बदली गईं']],
    [/^(\d+)\s+subagents?\s+running$/, ['$1 tác tử phụ đang chạy', '$1 个子智能体运行中', '$1 subagentes en ejecución', '$1 sous-agents en cours', '$1 सब-एजेंट चल रहे हैं']],
    [/^(\d+)\s+agents?\s+running$/, ['$1 tác tử đang chạy', '$1 个智能体运行中', '$1 agentes en ejecución', '$1 agents en cours', '$1 एजेंट चल रहे हैं']],
    [/^Turn\s+(\d+)\s+of\s+(\d+)$/, ['Lượt $1 / $2', '第 $1 / $2 轮', 'Turno $1 de $2', 'Tour $1 sur $2', 'चरण $1 / $2']],
    [/^Load older messages,\s+showing\s+(\d+)\s+of\s+(\d+)$/, ['Tải tin nhắn cũ hơn, đang hiển thị $1 / $2', '加载更早的消息，当前显示 $1 / $2', 'Cargar mensajes anteriores, mostrando $1 de $2', 'Charger les messages précédents, $1 sur $2 affichés', 'पुराने संदेश लोड करें, $2 में से $1 दिखाए जा रहे हैं']],
    [/^Showing\s+(\d+)\s+of\s+(\d+)$/, ['Đang hiển thị $1 / $2', '显示 $1 / $2', 'Mostrando $1 de $2', 'Affichage de $1 sur $2', '$2 में से $1 दिखाए जा रहे हैं']],
    [/^Select model,\s+current:\s+(.+)$/, ['Chọn mô hình, hiện tại: $1', '选择模型，当前：$1', 'Seleccionar modelo, actual: $1', 'Sélectionner un modèle, actuel : $1', 'मॉडल चुनें, वर्तमान: $1'], true],
    [/^Project:\s+(.+)$/, ['Dự án: $1', '项目：$1', 'Proyecto: $1', 'Projet : $1', 'प्रोजेक्ट: $1']],
    [/^Conversation:\s+(.+)$/, ['Cuộc trò chuyện: $1', '对话：$1', 'Conversación: $1', 'Conversation : $1', 'बातचीत: $1']],
  ];

  const AGO_UNITS = {
    s: ['giây trước', '秒前', 's', 's', 'सेकंड पहले'],
    m: ['phút trước', '分钟前', 'm', 'min', 'मिनट पहले'],
    h: ['giờ trước', '小时前', 'h', 'h', 'घंटे पहले'],
    d: ['ngày trước', '天前', 'd', 'j', 'दिन पहले'],
    w: ['tuần trước', '周前', 'sem', 'sem', 'सप्ताह पहले'],
  };
  const AGO_RE = /^(\d+)([smhdw])\s+ago$/;
  const PERM_ARIA_RE = /^Agent permissions preset selector,\s+current:\s+(.+)$/;

  function normalizeLang(lang) {
    if (typeof lang !== 'string') return 'en';
    const base = lang.trim().toLowerCase().split(/[-_]/)[0];
    return base === 'en' || Object.prototype.hasOwnProperty.call(LANG_INDEX, base) ? base : 'en';
  }

  function lookupExact(str, idx) {
    const direct = EXACT_MAP.get(str);
    if (direct) return direct[idx];
    if (str.indexOf(' ') !== -1) {
      const ci = EXACT_CI_MAP.get(str.toLowerCase());
      if (ci) return ci[idx];
    }
    if (str.length > 3 && str.slice(-3) === '...') {
      const base = str.slice(0, -3);
      const hit = EXACT_MAP.get(base) || (base.indexOf(' ') !== -1 ? EXACT_CI_MAP.get(base.toLowerCase()) : null);
      if (hit) return hit[idx] + '...';
    }
    return null;
  }

  function translateText(text, lang) {
    if (typeof text !== 'string' || !text) return text;
    const targetLang = normalizeLang(lang === undefined ? state.lang : lang);
    if (targetLang === 'en') return text;
    const idx = LANG_INDEX[targetLang];
    if (idx === undefined) return text;

    const ws = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    if (!ws) return text;
    const [, lead, core, trail] = ws;
    if (!core || core.length > 160 || PATH_OR_URL_RE.test(core)) return text;

    const lookup = core.replace(/[\u2018\u2019]/g, "'").replace(/\u2026/g, '...');
    const exact = lookupExact(lookup, idx);
    if (exact !== null) return lead + exact + trail;

    const ago = AGO_RE.exec(lookup);
    if (ago) {
      const u = AGO_UNITS[ago[2]][idx];
      const out = idx === 2 ? `hace ${ago[1]}${u}` : idx === 3 ? `il y a ${ago[1]} ${u}` : `${ago[1]} ${u}`;
      return lead + out + trail;
    }

    const perm = PERM_ARIA_RE.exec(lookup);
    if (perm) {
      const pVal = lookupExact(perm[1].trim(), idx) || perm[1];
      const out = [
        `Bộ chọn quyền tác tử, hiện tại: ${pVal}`,
        `智能体权限预设选择器，当前：${pVal}`,
        `Selector de permisos del agente, actual: ${pVal}`,
        `Sélecteur d’autorisations de l’agent, actuel : ${pVal}`,
        `एजेंट अनुमति प्रीसेट चयनकर्ता, वर्तमान: ${pVal}`,
      ][idx];
      return lead + out + trail;
    }

    const hasModel = MODEL_GUARD_RE.test(lookup);
    for (let t = 0; t < TEMPLATES.length; t++) {
      const entry = TEMPLATES[t];
      if (hasModel && !entry[2]) continue;
      const m = entry[0].exec(lookup);
      if (m) return lead + entry[1][idx].replace(/\$(\d)/g, (_, n) => m[Number(n)] || '') + trail;
    }
    return text;
  }

  const HARD_SKIP_TAGS = new Set(['PRE', 'CODE', 'SCRIPT', 'STYLE', 'SVG', 'NOSCRIPT', 'CANVAS', 'IFRAME', 'VIDEO', 'AUDIO']);
  const HARD_SKIP_CLASSES = ['monaco-editor', 'xterm', 'prose', 'markdown'];
  const HARD_SKIP_TESTIDS = new Set(['user-message-bubble', 'user-message-content']);
  const TEXT_SKIP_TESTIDS = new Set(['conversation-row-sidebar', 'project-header', 'breadcrumb-segment']);
  const SAFE_ATTRS = ['placeholder', 'data-placeholder', 'aria-label', 'title'];

  function hasClass(el, name) {
    if (!el) return false;
    if (el.classList && typeof el.classList.contains === 'function') return el.classList.contains(name);
    const cls = typeof el.className === 'string' ? el.className : '';
    return cls ? (' ' + cls + ' ').indexOf(' ' + name + ' ') !== -1 : false;
  }
  function getTag(el) {
    return el && typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  }
  function getAttr(el, name) {
    return el && typeof el.getAttribute === 'function' ? el.getAttribute(name) : null;
  }
  function isInputLike(el) {
    const tag = getTag(el);
    if (tag === 'TEXTAREA' || tag === 'INPUT') return true;
    const ce = getAttr(el, 'contenteditable');
    if (ce === null || ce === undefined) return false;
    const v = String(ce).toLowerCase();
    return v === '' || v === 'true' || v === 'plaintext-only';
  }
  function isButtonLike(el) {
    return getTag(el) === 'BUTTON' || getAttr(el, 'role') === 'button';
  }
  function isHardSkip(el) {
    if (!el || el.nodeType !== 1) return false;
    if (HARD_SKIP_TAGS.has(getTag(el))) return true;
    const id = el.id || '';
    if (id && id.indexOf('ag-atelier-') === 0) return true;
    for (let i = 0; i < HARD_SKIP_CLASSES.length; i++) if (hasClass(el, HARD_SKIP_CLASSES[i])) return true;
    const tid = getAttr(el, 'data-testid') || '';
    return (tid && HARD_SKIP_TESTIDS.has(tid)) || getAttr(el, 'data-ag-i18n-ignore') === 'true';
  }

  function computeContext(el) {
    let hardSkip = false, skipText = false, inSidebarUserRow = false, inAgentResponse = false, hasSelectText = false;
    for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      if (isHardSkip(cur)) { hardSkip = true; break; }
      if (isInputLike(cur)) skipText = true;
      const tid = getAttr(cur, 'data-testid') || '';
      if (tid && TEXT_SKIP_TESTIDS.has(tid)) {
        skipText = true;
        if (tid === 'conversation-row-sidebar' || tid === 'project-header') inSidebarUserRow = true;
      }
      if (hasClass(cur, 'agy-aux-tab-title')) skipText = true;
      if (tid === 'agent-response') inAgentResponse = true;
      if (hasClass(cur, 'select-text')) hasSelectText = true;
    }
    const inAgentProse = inAgentResponse && hasSelectText;
    return { hardSkip, skipText: skipText || inAgentProse, inSidebarUserRow, inAgentResponse, inAgentProse };
  }

  const origText = new WeakMap(), lastWritten = new WeakMap();
  const origAttrs = new WeakMap(), lastWrittenAttrs = new WeakMap();
  const HAS_WEAKREF = typeof WeakRef === 'function';
  const textRefMap = new WeakMap(), textRefs = new Set();
  const attrRefMap = new WeakMap(), attrRefs = new Set();

  function track(obj, map, set) {
    if (map.has(obj)) return;
    const ref = HAS_WEAKREF ? new WeakRef(obj) : obj;
    map.set(obj, ref);
    set.add(ref);
  }
  function untrack(obj, map, set) {
    const ref = map.get(obj);
    if (ref) { set.delete(ref); map.delete(obj); }
  }
  function deref(ref) {
    return HAS_WEAKREF ? ref.deref() : ref;
  }

  const state = { lang: 'en', enabled: false };
  let observer = null, flushHandle = null, flushKind = 0, domReadyHandler = null;
  const pendingRoots = new Set(), pendingTexts = new Set(), pendingAttrs = new Set();

  function isActive() { return state.enabled && state.lang !== 'en'; }

  function resolveSource(current, hadOrig, prevOrig, prevWritten) {
    if (!hadOrig) return { source: current, mutatedByReact: false };
    if ((prevWritten !== undefined && current === prevWritten) || current === prevOrig) {
      return { source: prevOrig, mutatedByReact: false };
    }
    return { source: current, mutatedByReact: true };
  }

  function processTextNode(node, lang) {
    if (!node || node.nodeType !== 3) return;
    const current = node.nodeValue;
    if (typeof current !== 'string' || !current.trim()) return;
    const hadOrig = origText.has(node);
    const prevOrig = hadOrig ? origText.get(node) : undefined;
    const prevWritten = lastWritten.get(node);
    const { source, mutatedByReact } = resolveSource(current, hadOrig, prevOrig, prevWritten);
    if (mutatedByReact) { origText.set(node, source); lastWritten.delete(node); }

    const translated = translateText(source, lang);
    if (translated === source) {
      if (prevWritten !== undefined && current === prevWritten && current !== source) node.nodeValue = source;
      lastWritten.delete(node);
      if (mutatedByReact) origText.delete(node);
      untrack(node, textRefMap, textRefs);
      return;
    }
    origText.set(node, source);
    if (node.nodeValue !== translated) node.nodeValue = translated;
    lastWritten.set(node, translated);
    track(node, textRefMap, textRefs);
  }

  function processElementAttrs(el, lang, ctx) {
    if (!el || el.nodeType !== 1 || typeof el.getAttribute !== 'function' || typeof el.setAttribute !== 'function') return;
    let origMap = origAttrs.get(el);
    let writtenMap = lastWrittenAttrs.get(el);

    if (ctx.inSidebarUserRow && !isButtonLike(el)) {
      const curAria = getAttr(el, 'aria-label');
      const origAria = origMap ? origMap.get('aria-label') : undefined;
      if (curAria !== 'New Conversation in Project' && origAria !== 'New Conversation in Project') return;
    }
    if (ctx.inAgentProse && !isButtonLike(el)) return;

    let anyActive = false;
    for (let i = 0; i < SAFE_ATTRS.length; i++) {
      const attr = SAFE_ATTRS[i];
      const current = el.getAttribute(attr);
      if (typeof current !== 'string' || !current.trim()) {
        if (writtenMap) writtenMap.delete(attr);
        if (origMap) origMap.delete(attr);
        continue;
      }
      const hadOrig = Boolean(origMap && origMap.has(attr));
      const prevOrig = hadOrig ? origMap.get(attr) : undefined;
      const prevWritten = writtenMap ? writtenMap.get(attr) : undefined;
      const { source, mutatedByReact } = resolveSource(current, hadOrig, prevOrig, prevWritten);
      if (mutatedByReact) { origMap.set(attr, source); if (writtenMap) writtenMap.delete(attr); }

      const translated = translateText(source, lang);
      if (translated === source) {
        if (prevWritten !== undefined && current === prevWritten && current !== source) el.setAttribute(attr, source);
        if (writtenMap) writtenMap.delete(attr);
        if (mutatedByReact) origMap.delete(attr);
        continue;
      }
      if (!origMap) { origMap = new Map(); origAttrs.set(el, origMap); }
      if (!writtenMap) { writtenMap = new Map(); lastWrittenAttrs.set(el, writtenMap); }
      origMap.set(attr, source);
      if (current !== translated) el.setAttribute(attr, translated);
      writtenMap.set(attr, translated);
      anyActive = true;
    }
    if (anyActive || (writtenMap && writtenMap.size > 0)) track(el, attrRefMap, attrRefs);
    else untrack(el, attrRefMap, attrRefs);
  }

  function walkElement(el, lang, ctx) {
    if (!el || el.nodeType !== 1 || isHardSkip(el)) return;
    const tid = getAttr(el, 'data-testid') || '';
    const inputLike = isInputLike(el);
    const inAgentResponse = ctx.inAgentResponse || tid === 'agent-response';
    const inAgentProse = ctx.inAgentProse || (inAgentResponse && hasClass(el, 'select-text'));
    const inSidebarUserRow = ctx.inSidebarUserRow || tid === 'conversation-row-sidebar' || tid === 'project-header';
    const skipText = ctx.skipText || inputLike || inAgentProse || TEXT_SKIP_TESTIDS.has(tid) || hasClass(el, 'agy-aux-tab-title');
    const nextCtx = { hardSkip: false, skipText, inSidebarUserRow, inAgentResponse, inAgentProse };

    processElementAttrs(el, lang, nextCtx);
    if (inputLike) return;

    const kids = el.childNodes;
    if (!kids || !kids.length) return;
    for (let i = 0; i < kids.length; i++) {
      const c = kids[i];
      if (!c) continue;
      if (c.nodeType === 3) { if (!skipText) processTextNode(c, lang); }
      else if (c.nodeType === 1) walkElement(c, lang, nextCtx);
    }
  }

  function restoreAll(clearOriginals) {
    for (const ref of Array.from(textRefs)) {
      const node = deref(ref);
      if (node) {
        const orig = origText.get(node), written = lastWritten.get(node);
        if (orig !== undefined && written !== undefined && node.nodeValue === written) node.nodeValue = orig;
        lastWritten.delete(node);
        if (clearOriginals) origText.delete(node);
        textRefMap.delete(node);
      }
      textRefs.delete(ref);
    }
    for (const ref of Array.from(attrRefs)) {
      const el = deref(ref);
      if (el) {
        const oMap = origAttrs.get(el), wMap = lastWrittenAttrs.get(el);
        if (oMap && wMap && typeof el.getAttribute === 'function' && typeof el.setAttribute === 'function') {
          for (const [attr, written] of wMap.entries()) {
            const orig = oMap.get(attr);
            if (orig !== undefined && el.getAttribute(attr) === written) el.setAttribute(attr, orig);
          }
          wMap.clear();
        }
        if (clearOriginals) { origAttrs.delete(el); lastWrittenAttrs.delete(el); }
        attrRefMap.delete(el);
      }
      attrRefs.delete(ref);
    }
  }

  function countLiveTranslatedNodes() {
    let count = 0;
    for (const ref of Array.from(textRefs)) {
      const node = deref(ref);
      if (!node || node.isConnected === false || !lastWritten.has(node)) {
        textRefs.delete(ref);
        if (node) textRefMap.delete(node);
      } else count++;
    }
    for (const ref of Array.from(attrRefs)) {
      const el = deref(ref);
      const w = el ? lastWrittenAttrs.get(el) : null;
      if (!el || el.isConnected === false || !w || w.size === 0) {
        attrRefs.delete(ref);
        if (el) attrRefMap.delete(el);
      } else count++;
    }
    return count;
  }

  // ---- Coalesced MutationObserver ----
  function cancelFlush() {
    if (flushHandle !== null) {
      if (flushKind === 1 && typeof G.cancelAnimationFrame === 'function') G.cancelAnimationFrame(flushHandle);
      else if (flushKind === 2 && typeof G.clearTimeout === 'function') G.clearTimeout(flushHandle);
      flushHandle = null;
      flushKind = 0;
    }
    pendingRoots.clear();
    pendingTexts.clear();
    pendingAttrs.clear();
  }

  function drainRecords() {
    if (observer && typeof observer.takeRecords === 'function') {
      try { observer.takeRecords(); } catch (_) {}
    }
  }

  function flushPending() {
    flushHandle = null;
    flushKind = 0;
    if (!isActive()) { pendingRoots.clear(); pendingTexts.clear(); pendingAttrs.clear(); return; }
    const lang = state.lang;
    const roots = Array.from(pendingRoots), texts = Array.from(pendingTexts), attrs = Array.from(pendingAttrs);
    pendingRoots.clear(); pendingTexts.clear(); pendingAttrs.clear();

    for (let i = 0; i < roots.length; i++) {
      const n = roots[i];
      if (!n || n.isConnected === false) continue;
      if (n.nodeType === 1) {
        const ctx = computeContext(n.parentElement);
        if (!ctx.hardSkip) walkElement(n, lang, ctx);
      } else if (n.nodeType === 3 && n.parentElement) {
        const ctx = computeContext(n.parentElement);
        if (!ctx.hardSkip && !ctx.skipText) processTextNode(n, lang);
      }
    }
    for (let i = 0; i < texts.length; i++) {
      const t = texts[i];
      if (!t || t.isConnected === false || !t.parentElement) continue;
      const ctx = computeContext(t.parentElement);
      if (!ctx.hardSkip && !ctx.skipText) processTextNode(t, lang);
    }
    for (let i = 0; i < attrs.length; i++) {
      const el = attrs[i];
      if (!el || el.isConnected === false) continue;
      const ctx = computeContext(el);
      if (!ctx.hardSkip) processElementAttrs(el, lang, ctx);
    }
    drainRecords();
  }

  function scheduleFlush() {
    if (flushHandle !== null || !isActive()) return;
    if (!(G.document && G.document.hidden) && typeof G.requestAnimationFrame === 'function') {
      flushKind = 1; flushHandle = G.requestAnimationFrame(flushPending);
    } else if (typeof G.setTimeout === 'function') {
      flushKind = 2; flushHandle = G.setTimeout(flushPending, 16);
    } else flushPending();
  }

  function onMutations(records) {
    if (!isActive() || !records || !records.length) return;
    let dirty = false;
    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      if (!r) continue;
      if (r.type === 'childList' && r.addedNodes && r.addedNodes.length) {
        for (let j = 0; j < r.addedNodes.length; j++) {
          const a = r.addedNodes[j];
          if (a && (a.nodeType === 1 || a.nodeType === 3)) { pendingRoots.add(a); dirty = true; }
        }
      } else if (r.type === 'characterData' && r.target && r.target.nodeType === 3) {
        if (r.target.nodeValue !== lastWritten.get(r.target)) { pendingTexts.add(r.target); dirty = true; }
      } else if (r.type === 'attributes' && r.target && r.target.nodeType === 1) {
        const w = lastWrittenAttrs.get(r.target);
        if (!r.attributeName || !w || r.target.getAttribute(r.attributeName) !== w.get(r.attributeName)) {
          pendingAttrs.add(r.target); dirty = true;
        }
      }
    }
    if (dirty) scheduleFlush();
  }

  function disconnectObserver() {
    if (observer) { try { observer.disconnect(); } catch (_) {} observer = null; }
    if (domReadyHandler && G.document && typeof G.document.removeEventListener === 'function') {
      G.document.removeEventListener('DOMContentLoaded', domReadyHandler);
      domReadyHandler = null;
    }
  }

  function ensureObserver() {
    if (observer || !isActive() || !G.document) return;
    const MO = G.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    if (typeof MO !== 'function') return;
    const target = G.document.body || G.document.documentElement;
    if (!target) {
      if (!domReadyHandler && typeof G.document.addEventListener === 'function') {
        domReadyHandler = function () { domReadyHandler = null; if (isActive()) { refresh(); ensureObserver(); } };
        G.document.addEventListener('DOMContentLoaded', domReadyHandler, { once: true });
      }
      return;
    }
    observer = new MO(onMutations);
    observer.observe(target, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: SAFE_ATTRS });
  }

  // ---- Public API ----
  function refresh() {
    if (!isActive()) { restoreAll(false); return getState(); }
    const rootEl = G.document ? G.document.body || G.document.documentElement : null;
    if (rootEl) {
      walkElement(rootEl, state.lang, { hardSkip: false, skipText: false, inSidebarUserRow: false, inAgentResponse: false, inAgentProse: false });
      drainRecords();
    }
    return getState();
  }

  function setLanguage(lang, enabled) {
    state.lang = normalizeLang(lang);
    state.enabled = enabled === undefined ? true : Boolean(enabled);
    if (!isActive()) { cancelFlush(); disconnectObserver(); restoreAll(false); return getState(); }
    ensureObserver(); refresh(); return getState();
  }
  function getState() { return { lang: state.lang, enabled: state.enabled, translatedNodesCount: isActive() ? countLiveTranslatedNodes() : 0 }; }
  function destroy() { cancelFlush(); disconnectObserver(); restoreAll(true); state.lang = 'en'; state.enabled = false; }
  const api = { version: '1.0.0', SUPPORTED_LANGUAGES, setLanguage, translateText, refresh, getState, destroy };
  G.__AG_ATELIER_HOST_I18N__ = api;
  if (G.window && G.window !== G) G.window.__AG_ATELIER_HOST_I18N__ = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
