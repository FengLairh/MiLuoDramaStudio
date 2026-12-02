!macro customWelcomePage
  LangString StudioWelcomeTitle 2052 "安装 MiLuoDramaStudio"
  LangString StudioWelcomeTitle 1033 "Install MiLuoDramaStudio"
  LangString StudioWelcomeText 2052 "剧本配音工作台 · ${VERSION}$\r$\n$\r$\n导入剧本，为角色选择音色，逐句试听并导出配音。$\r$\n$\r$\n接下来可以选择安装位置。已有的 Drama 3 模型可在安装完成后从原目录加载。"
  LangString StudioWelcomeText 1033 "Dialogue dubbing studio · ${VERSION}$\r$\n$\r$\nImport a script, assign voices to your cast, then preview and export the dialogue.$\r$\n$\r$\nChoose where to install the app. You can select your existing Drama 3 model folder after setup."
  LangString StudioFinishTitle 2052 "工作台已安装"
  LangString StudioFinishTitle 1033 "Your studio is ready"
  LangString StudioFinishText 2052 "打开 MiLuoDramaStudio，在「项目管理」中新建配音项目，再点「导入剧本 / 台词」开始。$\r$\n$\r$\n使用本地模型时，请在「设置 → 本地配音引擎」中选择模型目录。"
  LangString StudioFinishText 1033 "Open MiLuoDramaStudio, create a project under Projects, then choose Import script.$\r$\n$\r$\nTo use a local model, open Settings and choose your model folder under Local voice engine."
  !define MUI_WELCOMEPAGE_TITLE "$(StudioWelcomeTitle)"
  !define MUI_WELCOMEPAGE_TEXT "$(StudioWelcomeText)"
  !insertmacro skipPageIfUpdated
  !insertmacro MUI_PAGE_WELCOME
  ; The standard electron-builder finish page keeps the launch and update behavior.
  !define MUI_FINISHPAGE_TITLE "$(StudioFinishTitle)"
  !define MUI_FINISHPAGE_TEXT "$(StudioFinishText)"
!macroend
