import 'ant-design-vue/dist/reset.css';
import '@vue-flow/controls/dist/style.css';
import '@vue-flow/core/dist/style.css';
import '@vue-flow/core/dist/theme-default.css';
import '@vue-flow/minimap/dist/style.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/v3.css';
import './styles/magpie.css';

import Antd from 'ant-design-vue';
import { createApp } from 'vue';
import App from './App';
import { initAppearancePrefs } from './composables/useAppearancePrefs';
import { initI18n } from './i18n';

initAppearancePrefs();
initI18n();
createApp(App).use(Antd).mount('#app');
