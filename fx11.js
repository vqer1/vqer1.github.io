(function() {
    'use strict';

    Lampa.Platform.tv();

    if (window.online_filmix_fx11) return;
    window.online_filmix_fx11 = true;

    // =====================================================================
    //  FILMIX FX 10 (резерв, is-a.dev)
    //  Код устройства выдаёт APP-API, а привязку (list/add/remove)
    //  делает Cloudflare Worker, т.к. filmix.gg не отдаёт сессию
    //  кросс-доменному JS.
    // =====================================================================
    var FX11_CONFIG = {
        login: 'hutgtghordi22',
        pass: 'rk3y0a371c4',
        site_url: 'https://filmix.gg',
        // ВАЖНО: актуальный домен APP-API - filmixapp.cyou.
        // Старый filmixapp.vip больше не отвечает (и https у него битый).
        api_url: 'http://filmixapp.cyou/api/v2/',
        dev_apk: '2.2.13',
        // ВАЖНО: именно эти три поля попадают в vendor/model на сайте.
        // Они же - «имя устройства» в /consoles.
        dev_name: 'Lampa FX11',
        dev_vendor: 'Lampa',
        dev_model: 'FX11',
        dev_os: '12',
        // Резерв: is-a.dev (после одобрения PR #64706) или GitHub Pages — уже работает.
        // default_worker: 'https://filmixfx10.is-a.dev'
        default_worker: 'https://filmix-fx11.netlify.app'
    };

    var uid = Lampa.Storage.get('fxapi_uid', '');
    if (!uid) {
        uid = Lampa.Utils.uid(16);
        Lampa.Storage.set('fxapi_uid', uid);
    }

function workerUrl() {
        var w = Lampa.Storage.get('fx11_worker', '');
        if (!w) w = Lampa.Storage.get('fx5_worker', '');
        w = String(w).trim();
        while (w.charAt(w.length - 1) === '/') w = w.slice(0, -1);
        // старый/пустой workers.dev автоматически заменяем на Vercel (доступен из РФ без VPN)
        if (!w || /(^|\.)workers\.dev$/i.test(w.replace(/^https?:\/\//, '').split('/')[0])) {
            w = FX11_CONFIG.default_worker;
        }
        return w;
    }

    // Запасные адреса API. Если Netlify не отвечает — уходим на Vercel, затем Cloudflare.
    var BACKUP_WORKERS = [
        'https://filmix-fx7.vercel.app',
        'https://filmix-fx5.offtesrer3.workers.dev'
    ];
    var active_worker = '';
    function currentWorker() {
        return active_worker || workerUrl();
    }
    function tryBackupWorker(onDone) {
        for (var i = 0; i < BACKUP_WORKERS.length; i++) {
            if (BACKUP_WORKERS[i] !== currentWorker()) {
                active_worker = BACKUP_WORKERS[i];
                if (onDone) onDone(active_worker);
                return;
            }
        }
        if (onDone) onDone('');
    }

    // filmix-APP-API живёт только по http (у https неверный сертификат)
    var api_base = FX11_CONFIG.api_url;

    window.fxapi = {
        max_qualitie: 720,
        is_max_qualitie: false
    };

    var poll_timer = null;

    function getToken() {
        return Lampa.Storage.get('fxapi_token', '');
    }

    function buildDevParams(token) {
        var t = typeof token === 'string' ? token : getToken();
        var p = 'app_lang=ru_RU'
            + '&user_dev_apk=' + encodeURIComponent(FX11_CONFIG.dev_apk)
            + '&user_dev_id=' + encodeURIComponent(uid)
            + '&user_dev_name=' + encodeURIComponent(FX11_CONFIG.dev_model)
            + '&user_dev_os=' + encodeURIComponent(FX11_CONFIG.dev_os)
            + '&user_dev_vendor=' + encodeURIComponent(FX11_CONFIG.dev_vendor);
        if (t) p += '&user_dev_token=' + encodeURIComponent(t);
        return p;
    }

    // Все запросы к APP-API идут через Worker (HTTPS), т.к.:
    //  - filmixapp.cyou доступен только по http (сертификат не совпадает с хостом)
    //  - Lampa может быть на https => прямой http-запрос заблокируется
    //  - APP-API отдаёт ссылки ТОЛЬКО мобильному User-Agent (это делает Worker)
    function getApiEndpoint(method) {
        var w = currentWorker();
        if (!w) return api_base + method;
        return w + '/app?m=' + encodeURIComponent(method);
    }

    // =========================================================================
    // УДЕРЖАНИЕ УСТРОЙСТВА ЧЕРЕЗ CLOUDFLARE WORKER (FX7)
    // =========================================================================
    // filmix.gg не отдаёт сессию кросс-доменному JS, поэтому привязку
    // (list -> delete random if full -> add) делает Worker.
    // =========================================================================
    var AutoHealer = {
        is_healing: false,
        last_ok: 0,

        // Главная точка входа: гарантировать привязку устройства
        ensureDeviceBound: function(onReady, onError, isRetry) {
            var self = this;
            var w = currentWorker();

            if (!w) {
                Lampa.Noty.show('FX11: не задан адрес Worker (Настройки → FILMIX FX 10 (резерв, is-a.dev))');
                if (onReady) onReady(false);
                return;
            }

            if (self.is_healing) {
                if (onReady) onReady(true);
                return;
            }
            self.is_healing = true;

            var url = w + '/ensure?uid=' + encodeURIComponent(uid) +
                      '&name=' + encodeURIComponent(FX11_CONFIG.dev_model) +
                      '&vendor=' + encodeURIComponent(FX11_CONFIG.dev_vendor) +
                      '&title=' + encodeURIComponent(FX11_CONFIG.dev_name) +
                      '&token=' + encodeURIComponent(getToken()) +
                      '&_=' + Date.now();

            var net = new Lampa.Reguest();
            net.timeout(40000);
            net.silent(url, function(res) {
                self.is_healing = false;

                if (res && res.ok) {
                    self.last_ok = Date.now();

                    // КЛЮЧЕВОЕ: Worker отдаёт token - это и есть user_dev_token
                    // (не путать с code / user_code: тот 4-символьный, только для привязки).
                    // Без токена APP-API не отдаёт ни профиль, ни ссылки на видео.
                    var tok = res.token || res.api_code || '';
                    if (tok) {
                        Lampa.Storage.set('fxapi_token', tok);
                        checkProfileAndUpdate(tok, function() {
                            if (onReady) onReady(true);
                        });
                        if (res.count) Lampa.Storage.set('fx11_count', res.count);
                        if (res.title) Lampa.Storage.set('fx11_title', res.title);
                        // reused = токен уже был привязан, ничего не меняли -> не шумим
                        if (!res.reused && (res.reason === 'bound' || res.reason === 'already_bound')) {
                            Lampa.Noty.show('FX11: устройство привязано (' + (res.count || 1) + '/5)');
                        }
                        return;
                    }

                    if (res.count) Lampa.Storage.set('fx11_count', res.count);
                    if (onReady) onReady(true);
                } else {
                    if (onError) onError(self.describe(res));
                }
            }, function() {
                self.is_healing = false;
                if (!isRetry) {
                    tryBackupWorker(function(next) {
                        if (next) self.ensureDeviceBound(onReady, onError, true);
                        else if (onError) onError('FX11: Worker недоступен. Проверьте адрес и деплой.');
                    });
                    return;
                }
                if (onError) onError('FX11: Worker недоступен. Проверьте адрес и деплой.');
            });
        },

        // Проверка «привязано ли» без изменений (по user_profile APP-API)
        checkBound: function(callback) {
            var net = new Lampa.Reguest();
            net.timeout(8000);
            net.silent(Lampa.Utils.addUrlComponent(getApiEndpoint('user_profile'), buildDevParams()),
                function(res) {
                    var ok = !!(res && res.user_data && (res.user_data.login || res.user_data.is_pro || res.user_data.is_pro_plus));
                    if (ok) updateQualityLimits(res.user_data);
                    callback(ok, res);
                },
                function() {
                    callback(false, null);
                });
        },

        // Полная перепривязка (кнопка в настройках / контекстное меню)
        rebindDevice: function(onReady, onError) {
            this.ensureDeviceBound(onReady, onError);
        },

        describe: function(res) {
            if (!res) return 'FX11: пустой ответ Worker';
            if (res.reason === 'login_failed') {
                return 'FX11: не удалось войти на filmix.gg (возможен блок Cloudflare).';
            }
            if (res.reason === 'no_code_from_api') {
                return 'FX11: APP-API не выдал код устройства.';
            }
            if (res.reason === 'not_found') {
                return 'FX11: Worker не нашёл endpoint — проверьте адрес.';
            }
            var steps = (res.log || []).map(function(s) {
                return s.step + ':' + (s.status || s.reason || s.count || '');
            }).join(', ');
            return 'FX11: привязка не удалась' + (steps ? ' [' + steps + ']' : '');
        }
    };

    // =========================================================================
    //  APP-API отдаёт is_pro / is_pro_plus (НЕ is_user_pro*).
    //  Раньше проверялись поля из HTML /consoles - из-за этого всегда 720p.
    // =========================================================================
    function updateQualityLimits(user_data) {
        window.fxapi.max_qualitie = 720;
        window.fxapi.is_bound = false;
        if (!user_data) return;

        // Привязанное устройство = APP-API вернул профиль по нашему токену.
        window.fxapi.is_bound = true;

        var plus = user_data.is_pro_plus || user_data.is_user_pro_plus;
        var pro = user_data.is_pro || user_data.is_user_pro;

        if (plus) window.fxapi.max_qualitie = 2160;
        else if (pro) window.fxapi.max_qualitie = 1080;
        else window.fxapi.max_qualitie = 1080;
    }

    // Какие качества реально есть у озвучки/серии.
    function filterQualitiesByPlan(quals) {
        var max_q = window.fxapi.max_qualitie || 720;
        return (quals || []).filter(function(q) {
            return q > 0 && q <= max_q;
        });
    }

    function checkProfileAndUpdate(token, onDone) {
        var net = new Lampa.Reguest();
        net.timeout(8000);
        net.silent(Lampa.Utils.addUrlComponent(getApiEndpoint('user_profile'), buildDevParams(token)), function(json) {
            if (json && json.user_data) {
                updateQualityLimits(json.user_data);
                Lampa.Storage.set('fxapi_status', json.user_data);
                if (onDone) onDone(json.user_data);
            } else {
                updateQualityLimits(null);
                if (onDone) onDone(null);
            }
            renderSettingsProfile();
        }, function() {
            if (onDone) onDone(null);
        });
    }

    function isObjectNotEmpty(obj) {
        return obj && !Array.isArray(obj) && Object.keys(obj).length > 0;
    }

    function normalizeResponse(data) {
        if (!data || !data.player_links) return data;
        var links = data.player_links;
        if (Array.isArray(links.playlist) && !links.playlist.length) {
            links.playlist = null;
        }
        return data;
    }

    function hasValidStreams(data) {
        var links = data && data.player_links;
        if (!links) return false;
        if (links.movie && links.movie.length) return true;
        if (isObjectNotEmpty(links.playlist)) return true;
        return false;
    }

    function isBlockedStream(translation) {
        return typeof translation === 'string' && translation.toLowerCase().indexOf('заблокировано ') === 0;
    }

    function extractQualities(link) {
        var m = link && link.match(/\[([\d,\s]*)\]/);
        if (!m) return [];
        var all = m[1].split(',').map(function(q) {
            return parseInt(q, 10);
        }).filter(function(q) {
            return q > 0;
        });
        return filterQualitiesByPlan(all);
    }

    function getMaxQuality(arr) {
        if (!arr || !arr.length) return 0;
        return Math.max.apply(null, arr);
    }

    function normalizeEpisodesMap(obj) {
        if (!obj) return {};
        if (Array.isArray(obj)) {
            var res = {};
            for (var i = 0; i < obj.length; i++) {
                res[String(i + 1)] = obj[i];
            }
            return res;
        }
        return obj;
    }

    function getSortedKeys(obj) {
        if (!isObjectNotEmpty(obj)) return [];
        return Object.keys(obj).sort(function(a, b) {
            return parseInt(a, 10) - parseInt(b, 10);
        });
    }

    // =========================================================================
    // ИСТОЧНИК ДАННЫХ Filmix FX11
    // =========================================================================
    function FilmixSource(component, object) {
        var network = new Lampa.Reguest();
        var extract = {};
        var results = [];
        var movie_obj = object;
        var similars = false;
        var filter_items = {};
        var choice = { season: 0, voice: 0, voice_name: '' };
        var is_retrying = false;

        function cleanTitle(str) {
            return (str || '').toLowerCase().replace(/[^a-zа-я0-9]/g, '');
        }

        this.search = function(_obj, items) {
            if (similars) this.find(items[0].id);
        };

        this.searchByTitle = function(obj, query) {
            var self = this;
            movie_obj = obj;
            var year = parseInt(((movie_obj.movie.release_date || movie_obj.movie.first_air_date || '0000') + '').slice(0, 4), 10);
            var orig = movie_obj.movie.original_name || movie_obj.movie.original_title || '';

            var url = Lampa.Utils.addUrlComponent(getApiEndpoint('search'), 'story=' + encodeURIComponent(query));
            url = Lampa.Utils.addUrlComponent(url, buildDevParams());

            network.clear();
            network.timeout(10000);
            network.silent(url, function(json) {
                if (!json || !Array.isArray(json)) {
                    component.doesNotAnswer();
                    return;
                }
                var by_year = json.filter(function(item) {
                    item.year = parseInt(item.year || (item.alt_name || '').split('-').pop(), 10);
                    return item.year > year - 2 && item.year < year + 2;
                });

                var exact = by_year.find(function(item) {
                    return item.year == year && cleanTitle(item.original_title) == cleanTitle(orig);
                });
                if (!exact) {
                    exact = by_year.find(function(item) {
                        return cleanTitle(item.original_title) == cleanTitle(orig);
                    });
                }
                if (!exact && by_year.length === 1) exact = by_year[0];

                if (exact) {
                    self.find(exact.id);
                } else if (json.length) {
                    similars = true;
                    component.similars(json);
                    component.loading(false);
                } else {
                    component.doesNotAnswer();
                }
            }, function() {
                component.doesNotAnswer();
            });
        };

        this.find = function(post_id) {
            var self = this;

            function loadPost(onFail) {
                network.clear();
                network.timeout(15000);
                network.silent(Lampa.Utils.addUrlComponent(getApiEndpoint('post/' + post_id), buildDevParams()), function(json) {
                    json = normalizeResponse(json);
                    if (json && hasValidStreams(json)) {
                        results = json;
                        buildExtractData(json);
                        buildFilters();
                        var list = getItemsList();
                        if (!list.length) component.doesNotAnswer();
                        else renderItems(list);
                        component.loading(false);
                        return;
                    }
                    if (onFail) onFail(json);
                    else handleNoStreams(json);
                }, function() {
                    if (onFail) onFail(null);
                    else component.doesNotAnswer();
                });
            }

            function handleNoStreams(json) {
                if (json && json.id) {
                    component.loading(false);
                    // Ссылки пустые почти всегда из-за сорванной привязки:
                    // перепривязываемся и пробуем ещё раз (один раз).
                    if (!self.is_retrying && AutoHealer.ensureDeviceBound) {
                        self.is_retrying = true;
                        AutoHealer.ensureDeviceBound(function() {
                            self.is_retrying = false;
                            loadPost(function(json2) {
                                if (json2 && json2.id) {
                                    component.empty('Ссылки недоступны: устройство не привязано. Нажмите «Обновить привязку» в настройках FX7.');
                                } else {
                                    component.doesNotAnswer();
                                }
                            });
                        }, function() {
                            self.is_retrying = false;
                            component.empty('Ссылки недоступны: устройство не привязано. Нажмите «Обновить привязку» в настройках FX7.');
                        });
                        return;
                    }
                    component.empty('Ссылки недоступны: устройство не привязано. Нажмите «Обновить привязку» в настройках FX7.');
                } else {
                    component.doesNotAnswer();
                }
            }

            loadPost(null);
        };

        this.extendChoice = function(saved) {
            Lampa.Arrays.extend(choice, saved, true);
        };

        this.reset = function() {
            component.reset();
            choice = { season: 0, voice: 0, voice_name: '' };
            buildExtractData(results);
            buildFilters();
            renderItems(getItemsList());
            component.saveChoice(choice);
        };

        this.filter = function(type, a, b) {
            choice[a.stype] = b.index;
            if (a.stype === 'voice') choice.voice_name = filter_items.voice[b.index];
            component.reset();
            buildExtractData(results);
            buildFilters();
            renderItems(getItemsList());
            component.saveChoice(choice);
        };

        this.destroy = function() {
            network.clear();
            results = null;
        };

        function buildExtractData(data) {
            extract = {};
            var links = data.player_links;
            if (isObjectNotEmpty(links.playlist)) {
                var s_idx = 0;
                for (var s_key in links.playlist) {
                    var season_obj = links.playlist[s_key];
                    ++s_idx;
                    var v_idx = 0;
                    var s_num = parseInt(s_key === '-1' ? '1' : s_key, 10);
                    for (var v_name in season_obj) {
                        var eps = normalizeEpisodesMap(season_obj[v_name]);
                        ++v_idx;
                        var folder = [];
                        for (var ep_key in eps) {
                            var ep_data = eps[ep_key];
                            if (!ep_data || !ep_data.link) continue;
                            var quals = filterQualitiesByPlan(ep_data.qualities);
                            if (!quals.length) continue;
                            var max_q = getMaxQuality(quals);
                            var file_url = ep_data.link.replace('%s.mp4', max_q + '.mp4');
                            var file_name = file_url.slice(file_url.lastIndexOf('/'));
                            var m = file_name.match(/s(\d+)e(\d+?)_\d+\.mp4/i);
                            var cur_s = s_num;
                            var cur_e = parseInt(ep_key, 10);
                            if (m) {
                                cur_s = parseInt(m[1], 10);
                                cur_e = parseInt(m[2], 10);
                            } else if (isNaN(cur_e)) continue;

                            folder.push({
                                id: cur_s + '_' + cur_e,
                                comment: cur_e + ' ' + Lampa.Lang.translate('torrent_serial_episode') + ' <i>' + ep_key + '</i>',
                                file: file_url,
                                episode: cur_e,
                                season: cur_s,
                                quality: max_q,
                                qualities: quals,
                                translation: v_idx
                            });
                        }
                        if (!extract[v_idx]) extract[v_idx] = { json: [], file: '' };
                        extract[v_idx].json.push({
                            id: s_idx,
                            comment: s_idx + ' ' + Lampa.Lang.translate('torrent_serial_season'),
                            folder: folder,
                            translation: v_idx
                        });
                    }
                }
            } else if (links.movie && links.movie.length > 0) {
                var m_idx = 0;
                for (var i in links.movie) {
                    var m_item = links.movie[i];
                    if (isBlockedStream(m_item.translation)) continue;
                    ++m_idx;
                    var q_list = extractQualities(m_item.link);
                    var best_q = getMaxQuality(q_list);
                    if (!best_q) continue;
                    var m_file = m_item.link.replace(/_\[([\d,\s]*)\]\.mp4/i, '_' + best_q + '.mp4');
                    extract[m_idx] = {
                        file: m_file,
                        translation: m_item.translation,
                        quality: best_q,
                        qualities: q_list
                    };
                }
            }
        }

        // Имя файла = ...<basename>_<quality>.mp4
        // Качества, которые реально есть у этой озвучки, лежат в element.qualities.
        function getStreamFile(element, max_quality, wanted) {
            var transl = extract[element.translation];
            var target_id = element.season + '_' + element.episode;
            var file = '';
            var available = [];

            if (transl) {
                if (element.season) {
                    for (var i in transl.json) {
                        var s_item = transl.json[i];
                        if (s_item.folder) {
                            for (var j in s_item.folder) {
                                var ep = s_item.folder[j];
                                if (ep.id == target_id) {
                                    file = ep.file;
                                    available = ep.qualities || [];
                                    break;
                                }
                            }
                        } else if (s_item.id == target_id) {
                            file = s_item.file;
                            available = s_item.qualities || [];
                            break;
                        }
                    }
                } else {
                    file = transl.file;
                    available = transl.qualities || [];
                }
            }

            available = filterQualitiesByPlan(available);
            max_quality = parseInt(max_quality, 10) || 0;

            // Не предлагаем качества, которых у файла нет (иначе 404/заглушка).
            function pick(q) {
                q = parseInt(q, 10);
                if (!q || !available.length) return max_quality;
                if (available.indexOf(q) !== -1) return q;
                var lower = available.filter(function(x) { return x <= q; });
                return lower.length ? getMaxQuality(lower) : getMaxQuality(available);
            }

            var quality_map = false;
            if (file) {
                var query_parts = file.split('?');
                var query_str = query_parts.length > 1 ? '?' + query_parts.slice(1).join('?') : '';
                var bare = query_parts[0];
                var prefix = bare.slice(0, bare.lastIndexOf('_')) + '_';

                var want_q = pick(wanted || max_quality);
                file = prefix + want_q + '.mp4' + query_str;

                quality_map = {};
                available.forEach(function(q) {
                    quality_map[q + 'p'] = prefix + q + '.mp4' + query_str;
                });
            }
            return { file: file, quality: quality_map };
        }

        function buildFilters() {
            filter_items = { season: [], voice: [], voice_info: [] };
            var pl = results.player_links.playlist;
            if (isObjectNotEmpty(pl)) {
                var s_keys = getSortedKeys(pl);
                s_keys.forEach(function(k) {
                    var label = k === '-1' ? '1' : k;
                    filter_items.season.push(Lampa.Lang.translate('torrent_serial_season') + ' ' + label);
                });
                var cur_s_key = s_keys[choice.season] || s_keys[0];
                var voices_obj = pl[cur_s_key];
                var v_id = 0;
                if (voices_obj) {
                    for (var v in voices_obj) {
                        ++v_id;
                        filter_items.voice.push(v);
                        filter_items.voice_info.push({ id: v_id });
                    }
                }
            }
            if (choice.voice_name) {
                var idx = filter_items.voice.map(function(v) { return v.toLowerCase(); }).indexOf(choice.voice_name.toLowerCase());
                if (idx === -1) choice.voice = 0;
                else if (idx !== choice.voice) choice.voice = idx;
            }
            if (choice.voice >= filter_items.voice.length) choice.voice = 0;
            if (filter_items.voice.length) choice.voice_name = filter_items.voice[choice.voice] || '';
            component.filter(filter_items, choice);
        }

        function getItemsList() {
            var items = [];
            if (isObjectNotEmpty(results.player_links.playlist)) {
                for (var k in extract) {
                    var v_data = extract[k];
                    for (var s in v_data.json) {
                        var s_folder = v_data.json[s];
                        if (s_folder.id == choice.season + 1) {
                            s_folder.folder.forEach(function(ep) {
                                if (ep.translation == filter_items.voice_info[choice.voice].id) {
                                    items.push({
                                        episode: parseInt(ep.episode, 10),
                                        season: ep.season,
                                        title: Lampa.Lang.translate('torrent_serial_episode') + ' ' + ep.episode + (ep.title ? ' - ' + ep.title : ''),
                                        quality: ep.quality + 'p ',
                                        translation: ep.translation,
                                        voice_name: filter_items.voice[choice.voice],
                                        info: filter_items.voice[choice.voice]
                                    });
                                }
                            });
                        }
                    }
                }
            } else if (Object.keys(results.player_links.movie || {}).length) {
                for (var m in extract) {
                    var mov = extract[m];
                    items.push({
                        title: mov.translation,
                        quality: mov.quality + 'p ',
                        qualitys: mov.qualities,
                        translation: m,
                        voice_name: mov.translation
                    });
                }
            }
            return items;
        }

        function toPlayObject(item) {
            var stream = getStreamFile(item, item.quality);
            return {
                title: item.title,
                url: stream.file,
                quality: stream.quality,
                timeline: item.timeline,
                callback: item.mark
            };
        }

        function renderItems(list) {
            component.reset();
            component.draw(list, {
                similars: similars,
                onEnter: function(item) {
                    var stream = getStreamFile(item, item.quality);
                    if (stream.file) {
                        var playlist = [];
                        var first = toPlayObject(item);
                        if (item.season) {
                            list.forEach(function(el) {
                                playlist.push(toPlayObject(el));
                            });
                        } else {
                            playlist.push(first);
                        }
                        if (playlist.length > 1) first.playlist = playlist;
                        Lampa.Player.play(first);
                        Lampa.Player.playlist(playlist);
                        if (item.mark) item.mark();
                    } else {
                        Lampa.Noty.show(Lampa.Lang.translate('online_nolink'));
                    }
                },
                onContextMenu: function(item, _html, _data, call) {
                    call(getStreamFile(item, item.quality));
                }
            });
        }
    }

    // =========================================================================
    // ПОЛНЫЙ КОМПОНЕНТ ОТОБРАЖЕНИЯ В LAMPA
    // =========================================================================
    function OnlineFX2Component(object) {
        var network = new Lampa.Reguest();
        var scroll = new Lampa.Scroll({ mask: true, over: true });
        var explorer = new Lampa.Explorer(object);
        var filter = new Lampa.Filter(object);
        var source = null;
        var last_focused = false;
        var initialized = false;
        var active_id = 0;
        var loaded_images = [];

        this.initialize = function() {
            var self = this;
            source = new FilmixSource(this, object);

            filter.onSearch = function(query) {
                Lampa.Activity.replace({ search: query, clarification: true });
            };
            filter.onBack = function() {
                self.start();
            };
            filter.onSelect = function(type, a, b) {
                if (type === 'filter') {
                    if (a.reset) source.reset();
                    else source.filter(type, a, b);
                } else if (type === 'sort') {
                    Lampa.Select.close();
                }
            };
            if (filter.addButtonBack) filter.addButtonBack();
            filter.render().find('.filter--sort').remove();

            explorer.appendFiles(scroll.render());
            explorer.appendHead(filter.render());
            scroll.body().addClass('torrent-list');
            scroll.minus(explorer.render().find('.explorer__files-head'));

            this.activity.loader(true);
            AutoHealer.ensureDeviceBound(function() {
                self.search();
            }, function(err_msg) {
                Lampa.Noty.show(err_msg || 'FX11: ошибка привязки');
                self.search();
            });
        };

        this.search = function() {
            this.activity.loader(true);
            source.extendChoice(this.getChoice());
            var q = object.search || object.movie.original_title || object.movie.original_name || object.movie.title || object.movie.name;
            source.searchByTitle(object, q);
        };

        this.getChoice = function() {
            var ch = Lampa.Storage.cache('online_choice_fxapi', 3000, {});
            var item = ch[active_id || object.movie.id] || {};
            Lampa.Arrays.extend(item, { season: 0, voice: 0, voice_name: '', voice_id: 0, episodes_view: {}, movie_view: '' });
            return item;
        };

        this.saveChoice = function(ch) {
            var all = Lampa.Storage.cache('online_choice_fxapi', 3000, {});
            all[active_id || object.movie.id] = ch;
            Lampa.Storage.set('online_choice_fxapi', all);
        };

        this.similars = function(json) {
            var self = this;
            json.forEach(function(elem) {
                var info_arr = [];
                var year = ((elem.start_date || elem.year || '') + '').slice(0, 4);
                if (elem.rating && elem.rating !== 'null' && elem.filmId) {
                    info_arr.push(Lampa.Template.get('online_prestige_rate', { rate: elem.rating }, true));
                }
                if (year) info_arr.push(year);
                if (elem.categories && elem.categories.length) {
                    info_arr.push(elem.categories.slice(0, 4).join(', '));
                }
                var ru_t = elem.title || elem.ru_title || elem.en_title || elem.nameRu || elem.nameEn;
                var orig_t = elem.original_title || elem.nameEn || '';
                elem.title = ru_t + (orig_t && orig_t !== ru_t ? ' / ' + orig_t : '');
                elem.time = elem.filmLength || '';
                elem.info = info_arr.join('<span class="online-prestige-split">●</span>');

                var folder = Lampa.Template.get('online_prestige_folder', elem);
                folder.on('hover:enter', function() {
                    self.activity.loader(true);
                    self.reset();
                    object.search_date = year;
                    active_id = elem.id;
                    source.extendChoice(self.getChoice());
                    source.search(object, [elem]);
                }).on('hover:focus', function(e) {
                    last_focused = e.target;
                    scroll.update($(e.target), true);
                });
                scroll.append(folder);
            });
        };

        this.clearImages = function() {
            loaded_images.forEach(function(img) {
                img.onerror = function() {};
                img.onload = function() {};
                img.src = '';
            });
            loaded_images = [];
        };

        this.reset = function() {
            last_focused = false;
            network.clear();
            this.clearImages();
            scroll.render().find('.empty').remove();
            scroll.clear();
        };

        this.filter = function(f_items, ch) {
            var self = this;
            var list = [{ title: Lampa.Lang.translate('torrent_parser_reset'), reset: true }];
            this.saveChoice(ch);
            var addGroup = function(stype, title) {
                var saved = self.getChoice();
                var vals = f_items[stype];
                var sub = [];
                var sel_idx = saved[stype];
                vals.forEach(function(v, i) {
                    sub.push({ title: v, selected: sel_idx == i, index: i });
                });
                list.push({ title: title, subtitle: vals[sel_idx], items: sub, stype: stype });
            };
            if (f_items.voice && f_items.voice.length) addGroup('voice', Lampa.Lang.translate('torrent_parser_voice'));
            if (f_items.season && f_items.season.length) addGroup('season', Lampa.Lang.translate('torrent_serial_season'));
            filter.set('filter', list);

            var chosen = [];
            if (f_items.voice && f_items.voice.length) chosen.push(Lampa.Lang.translate('torrent_parser_voice') + ': ' + f_items.voice[ch.voice]);
            if (f_items.season && f_items.season.length) chosen.push(Lampa.Lang.translate('torrent_serial_season') + ': ' + f_items.season[ch.season]);
            filter.chosen('filter', chosen);
            filter.chosen('sort', ['fxapi']);
        };

        this.getEpisodes = function(season_num, call) {
            var episodes = [];
            if (typeof object.movie.id === 'number' && object.movie.name) {
                var tmdb_q = 'tv/' + object.movie.id + '/season/' + season_num + '?api_key=' + Lampa.TMDB.key() + '&language=' + Lampa.Storage.get('language', 'ru');
                var tmdb_url = Lampa.TMDB.api(tmdb_q);
                network.timeout(10000);
                network.silent(tmdb_url, function(data) {
                    episodes = data.episodes || [];
                    call(episodes);
                }, function() {
                    call(episodes);
                });
            } else {
                call(episodes);
            }
        };

        this.getLastEpisode = function(list) {
            var last = 0;
            list.forEach(function(e) {
                if (typeof e.episode !== 'undefined') last = Math.max(last, parseInt(e.episode, 10));
            });
            return last;
        };

        this.watched = function(set_data) {
            var file_hash = Lampa.Utils.hash(object.movie.number_of_seasons ? object.movie.original_name : object.movie.original_title);
            var watched_all = Lampa.Storage.cache('online_watched_last', 5000, {});
            if (set_data) {
                if (!watched_all[file_hash]) watched_all[file_hash] = {};
                Lampa.Arrays.extend(watched_all[file_hash], set_data, true);
                Lampa.Storage.set('online_watched_last', watched_all);
            } else {
                return watched_all[file_hash];
            }
        };

        this.draw = function(items, params) {
            var self = this;
            params = params || {};
            if (!items.length) return this.empty();

            this.getEpisodes(items[0].season, function(tmdb_eps) {
                var viewed = Lampa.Storage.cache('online_view', 5000, []);
                var is_serial = !!object.movie.name;
                var choice = self.getChoice();
                var wide = window.innerWidth > 480;
                var scroll_to_element = false;
                var scroll_to_mark = false;

                items.forEach(function(el, index) {
                    var tmdb_ep = is_serial && tmdb_eps.length && !params.similars ? tmdb_eps.find(function(e) {
                        return e.episode_number == el.episode;
                    }) : false;
                    var ep_num = el.episode || index + 1;
                    var last_ep_viewed = choice.episodes_view[el.season];

                    Lampa.Arrays.extend(el, {
                        info: '',
                        quality: '',
                        time: Lampa.Utils.secondsToTime((tmdb_ep ? tmdb_ep.runtime : object.movie.runtime) * 60, true)
                    });

                    var hash_tl = Lampa.Utils.hash(el.season ? [el.season, el.episode, object.movie.original_title].join('') : object.movie.original_title);
                    var hash_behold = Lampa.Utils.hash(el.season ? [el.season, el.episode, object.movie.original_title, el.voice_name].join('') : object.movie.original_title + el.voice_name);
                    var hashes = { hash_timeline: hash_tl, hash_behold: hash_behold };
                    var meta_tags = [];

                    if (el.season) {
                        el.translate_episode_end = self.getLastEpisode(items);
                        el.translate_voice = el.voice_name;
                    }
                    el.timeline = Lampa.Timeline.view(hash_tl);

                    if (tmdb_ep) {
                        el.title = tmdb_ep.name;
                        if (el.info.length < 30 && tmdb_ep.vote_average) {
                            meta_tags.push(Lampa.Template.get('online_prestige_rate', { rate: parseFloat(tmdb_ep.vote_average + '').toFixed(1) }, true));
                        }
                        if (tmdb_ep.air_date && wide) {
                            meta_tags.push(Lampa.Utils.parseTime(tmdb_ep.air_date).full);
                        }
                    } else if (object.movie.release_date && wide) {
                        meta_tags.push(Lampa.Utils.parseTime(object.movie.release_date).full);
                    }

                    if (!is_serial && object.movie.tagline && el.info.length < 30) {
                        meta_tags.push(object.movie.tagline);
                    }
                    if (el.info) meta_tags.push(el.info);
                    if (meta_tags.length) {
                        el.info = meta_tags.map(function(t) { return '<span>' + t + '</span>'; }).join('<span class="online-prestige-split">●</span>');
                    }

                    var card = Lampa.Template.get('online_prestige_full', el);
                    var loader = card.find('.online-prestige__loader');
                    var img_box = card.find('.online-prestige__img');

                    if (!is_serial) {
                        if (choice.movie_view == hash_behold) scroll_to_element = card;
                    } else if (typeof last_ep_viewed !== 'undefined' && last_ep_viewed == ep_num) {
                        scroll_to_element = card;
                    }

                    if (is_serial && !tmdb_ep) {
                        img_box.append('<div class="online-prestige__episode-number">' + ('0' + (el.episode || index + 1)).slice(-2) + '</div>');
                        loader.remove();
                    } else {
                        var img = card.find('img')[0];
                        img.onerror = function() { img.src = './img/img_broken.svg'; };
                        img.onload = function() {
                            img_box.addClass('online-prestige__img--loaded');
                            loader.remove();
                            if (is_serial) {
                                img_box.append('<div class="online-prestige__episode-number">' + ('0' + (el.episode || index + 1)).slice(-2) + '</div>');
                            }
                        };
                        img.src = Lampa.TMDB.image('t/p/w300' + (tmdb_ep ? tmdb_ep.still_path : object.movie.backdrop_path));
                        loaded_images.push(img);
                    }

                    card.find('.online-prestige__timeline').append(Lampa.Timeline.render(el.timeline));

                    if (viewed.indexOf(hash_behold) !== -1) {
                        scroll_to_mark = card;
                        img_box.append('<div class="online-prestige__viewed">' + Lampa.Template.get('icon_viewed', {}, true) + '</div>');
                    }

                    el.mark = function() {
                        viewed = Lampa.Storage.cache('online_view', 5000, []);
                        if (viewed.indexOf(hash_behold) === -1) {
                            viewed.push(hash_behold);
                            Lampa.Storage.set('online_view', viewed);
                            if (card.find('.online-prestige__viewed').length === 0) {
                                img_box.append('<div class="online-prestige__viewed">' + Lampa.Template.get('icon_viewed', {}, true) + '</div>');
                            }
                        }
                        choice = self.getChoice();
                        if (!is_serial) choice.movie_view = hash_behold;
                        else choice.episodes_view[el.season] = ep_num;
                        self.saveChoice(choice);
                        self.watched({
                            balanser: 'fxapi',
                            balanser_name: 'Filmix FX11',
                            voice_id: choice.voice_id,
                            voice_name: choice.voice_name || el.voice_name,
                            episode: el.episode,
                            season: el.season
                        });
                    };

                    el.unmark = function() {
                        viewed = Lampa.Storage.cache('online_view', 5000, []);
                        if (viewed.indexOf(hash_behold) !== -1) {
                            Lampa.Arrays.remove(viewed, hash_behold);
                            Lampa.Storage.set('online_view', viewed);
                            if (Lampa.Manifest.app_digital >= 177) Lampa.Storage.remove('online_view', hash_behold);
                            card.find('.online-prestige__viewed').remove();
                        }
                    };

                    el.timeclear = function() {
                        el.timeline.percent = 0;
                        el.timeline.time = 0;
                        el.timeline.duration = 0;
                        Lampa.Timeline.update(el.timeline);
                    };

                    card.on('hover:enter', function() {
                        if (object.movie.id) Lampa.Favorite.add('history', object.movie, 100);
                        if (params.onEnter) params.onEnter(el, card, hashes);
                    }).on('hover:focus', function(e) {
                        last_focused = e.target;
                        if (params.onFocus) params.onFocus(el, card, hashes);
                        scroll.update($(e.target), true);
                    });

                    if (params.onRender) params.onRender(el, card, hashes);

                    self.contextMenu({
                        html: card,
                        element: el,
                        onFile: function(call) {
                            if (params.onContextMenu) params.onContextMenu(el, card, hashes, call);
                        },
                        onClearAllMark: function() {
                            items.forEach(function(it) { it.unmark(); });
                        },
                        onClearAllTime: function() {
                            items.forEach(function(it) { it.timeclear(); });
                        }
                    });

                    scroll.append(card);
                });

                if (scroll_to_element) last_focused = scroll_to_element[0];
                else if (scroll_to_mark) last_focused = scroll_to_mark[0];

                Lampa.Controller.enable('content');
            });
        };

        this.contextMenu = function(data) {
            data.html.on('hover:long', function() {
                function showMenu(file_data) {
                    var enabled = Lampa.Controller.enabled().name;
                    var menu = [];
                    if (Lampa.Platform.is('webos')) {
                        menu.push({ title: Lampa.Lang.translate('player_lauch') + ' - WebOS', player: 'webos' });
                    }
                    if (Lampa.Platform.is('android')) {
                        menu.push({ title: Lampa.Lang.translate('player_lauch') + ' - Android', player: 'android' });
                    }
                    menu.push({ title: Lampa.Lang.translate('player_lauch') + ' - Lampa', player: 'lampa' });
                    menu.push({ title: Lampa.Lang.translate('online_video'), separator: true });
                    menu.push({ title: Lampa.Lang.translate('torrent_parser_label_title'), mark: true });
                    menu.push({ title: Lampa.Lang.translate('torrent_parser_label_cancel_title'), unmark: true });
                    menu.push({ title: Lampa.Lang.translate('time_reset'), timeclear: true });

                    if (file_data) {
                        menu.push({ title: Lampa.Lang.translate('copy_link'), copylink: true });
                    }
                    menu.push({ title: Lampa.Lang.translate('more'), separator: true });
                    menu.push({ title: 'Принудительно перепривязать устройство (FX7)', fx7_rebind: true });
                    menu.push({ title: Lampa.Lang.translate('online_clear_all_marks'), clearallmark: true });
                    menu.push({ title: Lampa.Lang.translate('online_clear_all_timecodes'), timeclearall: true });

                    Lampa.Select.show({
                        title: Lampa.Lang.translate('title_action'),
                        items: menu,
                        onBack: function() {
                            Lampa.Controller.toggle(enabled);
                        },
                        onSelect: function(a) {
                            if (a.mark) data.element.mark();
                            if (a.unmark) data.element.unmark();
                            if (a.timeclear) data.element.timeclear();
                            if (a.clearallmark) data.onClearAllMark();
                            if (a.timeclearall) data.onClearAllTime();
                            Lampa.Controller.toggle(enabled);

                            if (a.fx7_rebind) {
                                AutoHealer.rebindDevice(function() {
                                    Lampa.Noty.show('FX11: перепривязка завершена');
                                }, function(err) {
                                    Lampa.Noty.show(err);
                                });
                            }
                            if (a.player) {
                                Lampa.Player.runas(a.player);
                                data.html.trigger('hover:enter');
                            }
                            if (a.copylink) {
                                if (file_data.quality) {
                                    var quals = [];
                                    for (var q in file_data.quality) {
                                        quals.push({ title: q, file: file_data.quality[q] });
                                    }
                                    Lampa.Select.show({
                                        title: Lampa.Lang.translate('settings_server_links'),
                                        items: quals,
                                        onBack: function() { Lampa.Controller.toggle(enabled); },
                                        onSelect: function(b) {
                                            Lampa.Utils.copyTextToClipboard(b.file, function() {
                                                Lampa.Noty.show(Lampa.Lang.translate('copy_secuses'));
                                            }, function() {
                                                Lampa.Noty.show(Lampa.Lang.translate('copy_error'));
                                            });
                                        }
                                    });
                                } else {
                                    Lampa.Utils.copyTextToClipboard(file_data.file, function() {
                                        Lampa.Noty.show(Lampa.Lang.translate('copy_secuses'));
                                    }, function() {
                                        Lampa.Noty.show(Lampa.Lang.translate('copy_error'));
                                    });
                                }
                            }
                        }
                    });
                }
                data.onFile(showMenu);
            }).on('hover:focus', function() {
                if (Lampa.Helper) Lampa.Helper.show('online_file', Lampa.Lang.translate('helper_online_file'), data.html);
            });
        };

        this.empty = function(msg) {
            var tpl = Lampa.Template.get('online_does_not_answer', { balanser: 'fxapi' });
            tpl.find('.online-empty__buttons').remove();
            tpl.find('.online-empty__title').text(msg || Lampa.Lang.translate('empty_title_two'));
            scroll.append(tpl);
            this.loading(false);
        };

        this.doesNotAnswer = function() {
            this.reset();
            var tpl = Lampa.Template.get('online_does_not_answer', { balanser: 'fxapi' });
            scroll.append(tpl);
            this.loading(false);
        };

        this.loading = function(status) {
            if (status) this.activity.loader(true);
            else {
                this.activity.loader(false);
                this.activity.toggle();
            }
        };

        this.start = function() {
            if (Lampa.Activity.active().activity !== this.activity) return;
            if (!initialized) {
                initialized = true;
                this.initialize();
            }
            Lampa.Background.immediately(Lampa.Utils.cardImgBackgroundBlur(object.movie));
            Lampa.Controller.add('content', {
                toggle: function() {
                    Lampa.Controller.collectionSet(scroll.render(), explorer.render());
                    Lampa.Controller.collectionFocus(last_focused || false, scroll.render());
                },
                up: function() {
                    if (Navigator.canmove('up')) Navigator.move('up');
                    else Lampa.Controller.toggle('head');
                },
                down: function() {
                    Navigator.move('down');
                },
                right: function() {
                    if (Navigator.canmove('right')) Navigator.move('right');
                    else filter.show(Lampa.Lang.translate('title_filter'), 'filter');
                },
                left: function() {
                    if (Navigator.canmove('left')) Navigator.move('left');
                    else Lampa.Controller.toggle('menu');
                },
                back: function() {
                    Lampa.Activity.backward();
                }
            });
            Lampa.Controller.toggle('content');
        };

        this.render = function() { return explorer.render(); };
        this.create = function() { return this.render(); };
        this.pause = function() {};
        this.stop = function() {};
        this.destroy = function() {
            network.clear();
            this.clearImages();
            explorer.destroy();
            scroll.destroy();
            clearInterval(poll_timer);
            if (source && source.destroy) source.destroy();
        };
    }

    // =========================================================================
    // ШАБЛОНЫ, СТИЛИ, ПЕРЕВОДЫ И НАСТРОЙКИ РАСШИРЕНИЯ FILMIX FX 5
    // =========================================================================
    function renderSettingsProfile() {
        var $box = $('[data-name="fxapi_profile"]');
        if (!$box.length) return;
        var st = Lampa.Storage.get('fxapi_status', {});
        var cur_token = getToken();
        var w = workerUrl();
        var title = Lampa.Storage.get('fx11_title', '');
        var count = Lampa.Storage.get('fx11_count', '');
        var worker_line = w
            ? 'Worker: <b>' + w.replace(/^https?:\/\//, '') + '</b>'
            : '<b style="color:#e0a03c">Worker не задан</b>';
        var bind_line = count !== '' ? 'Устройств: <b>' + count + '/5</b>' : '';
        var title_line = title ? 'Имя: <b>' + title + '</b>' : '';

        if (st && (st.login || st.is_pro || st.is_pro_plus)) {
            var badge = st.is_pro_plus ? 'PRO+' : (st.is_pro ? 'PRO' : 'FREE');
            $box.html(
                '<div class="fxapi-profile"><div class="fxapi-profile__wrap">' +
                '<div class="fxapi-profile__avatar"><div class="fxapi-profile__placeholder">' + (FX11_CONFIG.login.charAt(0).toUpperCase()) + '</div></div>' +
                '<div class="fxapi-profile__body">' +
                '<div class="fxapi-profile__title">' + (st.login || FX11_CONFIG.login) + ' (FX 7 · автопродление)</div>' +
                '<div class="fxapi-profile__meta">' +
                '<div class="fxapi-profile__badge">' + badge + '</div><br>' +
                'Макс. качество: <b>' + window.fxapi.max_qualitie + 'p</b><br>' +
                worker_line + '<br>' +
                (bind_line ? bind_line + '<br>' : '') +
                (title_line ? title_line + '<br>' : '') +
                'Токен: <b>' + (cur_token ? cur_token.slice(0, 10) + '...' : 'Авто') + '</b>' +
                '</div></div></div></div>'
            );
        } else {
            $box.html(
                '<div class="fxapi-profile fxapi-profile--empty">Устройство не привязано. Нажмите «Онлайн» или кнопку ниже (' + FX11_CONFIG.login + ')<br>' +
                worker_line + (bind_line ? '<br>' + bind_line : '') + '</div>'
            );
        }
    }

    function registerTemplatesAndLocales() {
        Lampa.Lang.add({
            online_watch: { ru: 'Смотреть онлайн', en: 'Watch online', ua: 'Дивитися онлайн' },
            online_video: { ru: 'Видео', en: 'Video', ua: 'Відео' },
            online_nolink: { ru: 'Не удалось извлечь ссылку', uk: 'Неможливо отримати посилання', en: 'Failed to fetch link' },
            helper_online_file: { ru: 'Удерживайте клавишу "ОК" для вызова контекстного меню', uk: 'Утримуйте клавішу "ОК" для виклику контекстного меню', en: 'Hold the "OK" key to bring up the context menu' },
            title_online: { ru: 'Онлайн', uk: 'Онлайн', en: 'Online' },
            copy_secuses: { ru: 'Код скопирован в буфер обмена', uk: 'Код скопійовано в буфер обміну', en: 'Code copied to clipboard' },
            copy_fail: { ru: 'Ошибка при копировании', uk: 'Помилка при копіюванні', en: 'Copy error' },
            online_clear_all_marks: { ru: 'Очистить все метки', uk: 'Очистити всі мітки', en: 'Clear all labels' },
            online_clear_all_timecodes: { ru: 'Очистить все тайм-коды', uk: 'Очистити всі тайм-коди', en: 'Clear all timecodes' },
            online_balanser_dont_work: { ru: 'Поиск не дал результатов', uk: 'Пошук не дав результатів', en: 'The search did not return any results' }
        });

        Lampa.Template.add('fxapi_profile_css', '<style>.fxapi-profile{margin:1em 0;padding:1em;background:rgba(255,255,255,.08);border-radius:.6em;line-height:1.35}.fxapi-profile--empty{opacity:.75;padding:1.2em 1em}.fxapi-profile__wrap{display:flex;gap:1em;align-items:center}.fxapi-profile__avatar{width:4.5em;height:4.5em;border-radius:50%;overflow:hidden;background:rgba(0,0,0,.35);flex-shrink:0;display:flex;align-items:center;justify-content:center}.fxapi-profile__placeholder{font-size:1.8em;font-weight:600;text-transform:uppercase}.fxapi-profile__title{font-size:1.25em;font-weight:600}.fxapi-profile__meta{opacity:.85;font-size:.92em;margin-top:.45em}.fxapi-profile__badge{display:inline-block;margin-bottom:.35em;padding:.15em .55em;border-radius:.3em;background:rgba(117,199,27,.35);font-size:.88em;font-weight:600}</style>');
        $('body').append(Lampa.Template.get('fxapi_profile_css', {}, true));

        Lampa.Template.add('online_prestige_css', '<style>.online-prestige{position:relative;border-radius:.3em;background-color:rgba(0,0,0,0.3);display:flex;will-change:transform}.online-prestige__body{padding:1.2em;line-height:1.3;flex-grow:1;position:relative}@media screen and (max-width:480px){.online-prestige__body{padding:.8em 1.2em}}.online-prestige__img{position:relative;width:13em;flex-shrink:0;min-height:8.2em}.online-prestige__img>img{position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover;border-radius:.3em;opacity:0;transition:opacity .3s}.online-prestige__img--loaded>img{opacity:1}@media screen and (max-width:480px){.online-prestige__img{width:7em;min-height:6em}}.online-prestige__folder{padding:1em;flex-shrink:0}.online-prestige__folder>svg{width:4.4em !important;height:4.4em !important}.online-prestige__viewed{position:absolute;top:1em;left:1em;background:rgba(0,0,0,0.45);border-radius:100%;padding:.25em;font-size:.76em}.online-prestige__viewed>svg{width:1.5em !important;height:1.5em !important}.online-prestige__episode-number{position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;font-size:2em}.online-prestige__loader{position:absolute;top:50%;left:50%;width:2em;height:2em;margin-left:-1em;margin-top:-1em;background:url(./img/loader.svg) no-repeat center center;background-size:contain}.online-prestige__head,.online-prestige__footer{display:flex;justify-content:space-between;align-items:center}.online-prestige__timeline{margin:.8em 0}.online-prestige__timeline>.time-line{display:block !important}.online-prestige__title{font-size:1.7em;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:1;line-clamp:1;-webkit-box-orient:vertical}@media screen and (max-width:480px){.online-prestige__title{font-size:1.4em}}.online-prestige__time{padding-left:2em}.online-prestige__info{display:flex;align-items:center}.online-prestige__info>*{overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:1;line-clamp:1;-webkit-box-orient:vertical}.online-prestige__quality{padding-left:1em;white-space:nowrap}.online-prestige .online-prestige-split{font-size:.8em;margin:0 1em;flex-shrink:0}.online-prestige.focus::after{content:\'\';position:absolute;top:-0.6em;left:-0.6em;right:-0.6em;bottom:-0.6em;border-radius:.7em;border:solid .3em #fff;z-index:-1;pointer-events:none}.online-prestige+.online-prestige{margin-top:1.5em}.online-prestige--folder .online-prestige__footer{margin-top:.8em}.online-prestige-rate{display:inline-flex;align-items:center}.online-prestige-rate>svg{width:1.3em !important;height:1.3em !important}.online-prestige-rate>span{font-weight:600;font-size:1.1em;padding-left:.7em}.online-empty{line-height:1.4}.online-empty__title{font-size:2em;margin-bottom:.9em}.online-empty-template{background-color:rgba(255,255,255,0.3);padding:1em;display:flex;align-items:center;border-radius:.3em}.online-empty-template>*{background:rgba(0,0,0,0.3);border-radius:.3em}.online-empty-template__ico{width:4em;height:4em;margin-right:2.4em}.online-empty-template__body{height:1.7em;width:70%}.online-empty-template+.online-empty-template{margin-top:1em}</style>');
        $('body').append(Lampa.Template.get('online_prestige_css', {}, true));

        Lampa.Template.add('online_prestige_full', '<div class="online-prestige online-prestige--full selector"><div class="online-prestige__img"><img alt=""><div class="online-prestige__loader"></div></div><div class="online-prestige__body"><div class="online-prestige__head"><div class="online-prestige__title">{title}</div><div class="online-prestige__time">{time}</div></div><div class="online-prestige__timeline"></div><div class="online-prestige__footer"><div class="online-prestige__info">{info}</div><div class="online-prestige__quality">{quality}</div></div></div></div>');
        Lampa.Template.add('online_prestige_folder', '<div class="online-prestige online-prestige--folder selector"><div class="online-prestige__folder"><svg viewBox="0 0 128 112" fill="none" xmlns="http://www.w3.org/2000/svg"><rect y="20" width="128" height="92" rx="13" fill="white"></rect><path d="M29.9963 8H98.0037C96.0446 3.3021 91.4079 0 86 0H42C36.5921 0 31.9555 3.3021 29.9963 8Z" fill="white" fill-opacity="0.23"></path><rect x="11" y="8" width="106" height="76" rx="13" fill="white" fill-opacity="0.51"></rect></svg></div><div class="online-prestige__body"><div class="online-prestige__head"><div class="online-prestige__title">{title}</div><div class="online-prestige__time">{time}</div></div><div class="online-prestige__footer"><div class="online-prestige__info">{info}</div></div></div></div>');
        Lampa.Template.add('online_does_not_answer', '<div class="online-empty"><div class="online-empty__title" style="font-size: 2em; margin-bottom: .9em;">#{online_balanser_dont_work}</div><div class="online-empty__templates"><div class="online-empty-template"><div class="online-empty-template__ico"></div><div class="online-empty-template__body"></div></div><div class="online-empty-template"><div class="online-empty-template__ico"></div><div class="online-empty-template__body"></div></div><div class="online-empty-template"><div class="online-empty-template__ico"></div><div class="online-empty-template__body"></div></div></div></div>');
        Lampa.Template.add('online_prestige_rate', '<div class="online-prestige-rate"><svg width="17" height="16" viewBox="0 0 17 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M8.39409 0.192139L10.99 5.30994L16.7882 6.20387L12.5475 10.4277L13.5819 15.9311L8.39409 13.2425L3.20626 15.9311L4.24065 10.4277L0 6.20387L5.79819 5.30994L8.39409 0.192139Z" fill="#fff"></path></svg><span>{rate}</span></div>');
    }

    function startPlugin() {
        registerTemplatesAndLocales();

        var plugin_manifest = {
            type: 'video',
            version: '5.0.0',
            name: 'Онлайн - Filmix FX11 (резерв)',
            description: 'Автоматическое удержание привязки устройства на filmix.gg через Cloudflare Worker',
            component: 'online_fx11',
            onContextMenu: function() {
                return { name: Lampa.Lang.translate('online_watch') + ' (FX7)', description: '' };
            },
            onContextLauch: function(movie_card) {
                Lampa.Component.add('online_fx11', OnlineFX2Component);
                Lampa.Activity.push({
                    url: '',
                    title: Lampa.Lang.translate('title_online') + ' - FX7',
                    component: 'online_fx11',
                    search: movie_card.title,
                    search_one: movie_card.title,
                    search_two: movie_card.original_title,
                    movie: movie_card,
                    page: 1
                });
            }
        };

        Lampa.Manifest.plugins = plugin_manifest;
        Lampa.Component.add('online_fx11', OnlineFX2Component);

        var btn_html = '<div class="full-start__button selector view--online" data-subtitle="Filmix FX11 Backup">' +
            '<svg width="135" height="147" viewBox="0 0 135 147" fill="none" xmlns="http://www.w3.org/2000/svg">' +
            '<path d="M121.5 96.8823C139.5 86.49 139.5 60.5092 121.5 50.1169L41.25 3.78454C23.25 -6.60776 0.750004 6.38265 0.750001 27.1673L0.75 51.9742C4.70314 35.7475 23.6209 26.8138 39.0547 35.7701L94.8534 68.1505C110.252 77.0864 111.909 97.8693 99.8725 109.369L121.5 96.8823Z" fill="currentColor"/>' +
            '<path d="M63 84.9836C80.3333 94.991 80.3333 120.01 63 130.017L39.75 143.44C22.4167 153.448 0.749999 140.938 0.75 120.924L0.750001 94.0769C0.750002 74.0621 22.4167 61.5528 39.75 71.5602L63 84.9836Z" fill="currentColor"/>' +
            '</svg>' +
            '<span>#{title_online}</span>' +
            '</div>';

        Lampa.Listener.follow('full', function(e) {
            if (e.type === 'complite') {
                var $btn = $(Lampa.Lang.translate(btn_html));
                $btn.on('hover:enter', function() {
                    Lampa.Component.add('online_fx11', OnlineFX2Component);
                    Lampa.Activity.push({
                        url: '',
                        title: Lampa.Lang.translate('title_online'),
                        component: 'online_fx11',
                        search: e.data.movie.title,
                        search_one: e.data.movie.title,
                        search_two: e.data.movie.original_title,
                        movie: e.data.movie,
                        page: 1
                    });
                });
                e.object.activity.render().find('.view--torrent').after($btn);
            }
        });

        Lampa.Params.select('fxapi_token', '', '');
        Lampa.Params.select('fx11_worker', FX11_CONFIG.default_worker, '');

        Lampa.SettingsApi.addComponent({
            component: 'fxapi',
            name: 'Filmix FX 11',
            icon: '<svg height="57" viewBox="0 0 58 57" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M20 20.3735V45H26.8281V34.1262H36.724V26.9806H26.8281V24.3916C26.8281 21.5955 28.9062 19.835 31.1823 19.835H39V13H26.8281C23.6615 13 20 15.4854 20 20.3735Z" fill="white"/><rect x="2" y="2" width="54" height="53" rx="5" stroke="white" stroke-width="4"/></svg>'
        });

        Lampa.Template.add('settings_fxapi', '<div>' +
            '<div class="settings-param" data-name="fxapi_profile" data-static="true"></div>' +
            '<div class="settings-param selector" data-name="fxapi_add" data-static="true">' +
                '<div class="settings-param__name">Привязать устройство (авто: освободит место при 5/5)</div>' +
                '<div class="settings-param__descr">Аккаунт: ' + FX11_CONFIG.login + '</div>' +
            '</div>' +
            '<div class="settings-param selector" data-name="fxapi_refresh" data-static="true">' +
                '<div class="settings-param__name">Проверить и обновить профиль Filmix</div>' +
            '</div>' +
            '<div class="settings-param selector" data-name="fx11_worker" data-type="input" placeholder="https://filmix-fx11.netlify.app">' +
                '<div class="settings-param__name">Адрес Cloudflare Worker</div>' +
                '<div class="settings-param__descr">Развёрнутый worker.js, без слэша на конце</div>' +
                '<div class="settings-param__value"></div>' +
            '</div>' +
            '<div class="settings-param selector" data-name="fxapi_token" data-type="input" placeholder="Токен подставляется автоматически">' +
                '<div class="settings-param__name">Текущий ТОКЕН Filmix</div>' +
                '<div class="settings-param__value"></div>' +
            '</div>' +
        '</div>');

        Lampa.Storage.listener.follow('change', function(e) {
            if (e.name === 'fx11_worker') {
                renderSettingsProfile();
            }
            if (e.name === 'fxapi_token') {
                window.fxapi.is_max_qualitie = false;
                if (e.value) checkProfileAndUpdate(e.value);
                else renderSettingsProfile();
            }
        });

        Lampa.Settings.listener.follow('open', function(e) {
            if (e.name !== 'fxapi') return;
            renderSettingsProfile();
            var t = getToken();
            if (t) checkProfileAndUpdate(t);

            e.body.find('[data-name="fxapi_refresh"]').unbind('hover:enter').on('hover:enter', function() {
                AutoHealer.ensureDeviceBound(function() {
                    renderSettingsProfile();
                    Lampa.Noty.show('FX11: устройство активно');
                }, function(err) {
                    Lampa.Noty.show(err);
                });
            });

            e.body.find('[data-name="fxapi_add"]').unbind('hover:enter').on('hover:enter', function() {
                AutoHealer.rebindDevice(function() {
                    var new_t = getToken();
                    e.body.find('[data-name="fxapi_token"] .settings-param__value').text(new_t);
                    renderSettingsProfile();
                }, function(err) {
                    Lampa.Noty.show(err);
                });
            });
        });

        var init_token = getToken();
        if (init_token) checkProfileAndUpdate(init_token);

        if (Lampa.Manifest.app_digital >= 177) {
            Lampa.Storage.sync('online_choice_fxapi', 'object_object');
        }
    }

    startPlugin();
})();
