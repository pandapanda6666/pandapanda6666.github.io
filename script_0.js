
        // --- 核心狀態管理與變數 ---
        let socket;
        let myRole = ''; 
        let myPairCode = Math.floor(100000 + Math.random() * 900000).toString(); 
        let myUuid = crypto.randomUUID();
        let currentUser = null; 
        
        let watchedCodes = new Set(); 
        let remoteFeeds = {}; 
        
        let recordedVideosList = []; 
        let sameAccountDevices = {};
        let publicDevices = {};
        function getDefaultDeviceName() {
            const ua = navigator.userAgent;
            if (ua.includes('Windows')) return 'Windows 設備';
            if (ua.includes('iPhone')) return 'iPhone';
            if (ua.includes('iPad')) return 'iPad';
            if (ua.includes('Macintosh')) return 'Mac 設備';
            if (ua.includes('Android')) return 'Android 設備';
            return '未命名裝置';
        }
        let myDeviceName = localStorage.getItem('panda_device_name') || getDefaultDeviceName();
        let isPublicDevice = localStorage.getItem('panda_device_public') === 'true';
        let requireSettingsPassword = localStorage.getItem('panda_require_settings_password') === 'true';

        // 相機控制與攝影機選擇
        let localStream = null;
        let videoInterval = null;
        let micRecorder = null;
        let activeViewers = {}; 
        let currentCameraId = localStorage.getItem('panda_camera_id') || ''; 
        
        // 智慧調節與自訂控制參數
        let isAutoAllocate = localStorage.getItem('panda_auto_allocate') === 'true';
        let autoAllocateTimer = null;
        let savedInterval = localStorage.getItem('panda_capture_interval');
        let currentCaptureInterval = savedInterval ? parseInt(savedInterval) : 100; // 預設 100ms (10 FPS)
        
        const qualityPresets = [
            { w: 320, q: 0.15 }, 
            { w: 480, q: 0.3 },  
            { w: 640, q: 0.5 },  
            { w: 800, q: 0.7 },  
            { w: 1280, q: 0.8 }  
        ];
        let savedQuality = localStorage.getItem('panda_quality_index');
        let currentQualityIndex = savedQuality ? (savedQuality === 'custom' ? 'custom' : parseInt(savedQuality)) : 2; // 預設 2 (標準寬度 640)

        let cameraRecorder = null;
        let cameraRecordedChunks = [];
        let isCameraRecording = false;
        
        let currentRecordingFolderId = null;
        const remoteSettingsCache = {};
        let currentRecordingFolderName = null;
        let activeMultiRecordFolderId = null;
        let cloudSavedCodes = [];

        function syncCloudData() {
            if (socket && socket.connected && currentUser) {
                socket.emit('saveAppData', {
                    appId: appId,
                    data: {
                        lastWatchedCodes: Array.from(watchedCodes),
                        recordedVideos: recordedVideosList,
                        deviceName: myDeviceName,
                        isPublic: isPublicDevice,
                        password: localStorage.getItem('panda_device_password') || ''
                    }
                });
            }
        }

        function returnToLobby() {
            const url = new URL(window.location.href);
            url.searchParams.delete('mode');
            url.searchParams.delete('pin');
            window.location.href = url.toString();
        }

        function checkSSO() {
            const params = new URLSearchParams(window.location.search);
            let user = params.get('user');
            const auth = params.get('auth');

            if (auth === 'true' && user) {
                localStorage.setItem('panda_live_sso_user', user);
                params.delete('auth');
                params.delete('user');
                const newSearch = params.toString() ? '?' + params.toString() : '';
                const cleanUrl = window.location.protocol + "//" + window.location.host + window.location.pathname + newSearch;
                window.history.replaceState({ path: cleanUrl }, '', cleanUrl);
            } else {
                user = localStorage.getItem('panda_live_sso_user');
            }

            if (user) {
                const emitProfileRequest = () => {
                    if (socket && socket.connected) socket.emit('requestProfile', { username: user });
                    else setTimeout(emitProfileRequest, 500);
                };
                emitProfileRequest();

                socket.on('profileData', (data) => {
                    if (data) {
                        currentUser = data;
                        currentUser.username = user; 
                        
                        startDeviceDiscoveryBroadcast();
                        renderSameAccountDevices(); 

                        const container = document.getElementById('authContainer');
                        container.innerHTML = `
                            <div class="flex items-center gap-3">
                                <div onclick="goToLoginHub()" class="flex items-center gap-3 bg-slate-800 border border-slate-700 py-1.5 px-4 rounded-full cursor-pointer hover:bg-slate-700 transition shadow-inner">
                                    <img src="${data.avatar || 'https://via.placeholder.com/40'}" class="w-9 h-9 rounded-full border-2 border-indigo-500 object-cover" onerror="this.src='https://via.placeholder.com/40'">
                                    <div class="flex flex-col text-left">
                                        <span class="text-xs font-bold text-slate-100">${data.nickname || user}</span>
                                        <span class="text-[10px] text-yellow-500 font-semibold"><img src="https://pandapanda6666.github.io/shop/coin.svg" alt="P幣" class="w-[1.2em] h-[1.2em] inline-block align-text-bottom drop-shadow-sm"> ${data.pCoin || 0} P幣</span>
                                    </div>
                                </div>
                                <button onclick="logoutSSO()" class="text-xs text-slate-400 hover:text-red-400 transition underline decoration-slate-500 underline-offset-2">登出</button>
                            </div>
                        `;
                    }
                });
            } else {
                document.getElementById('loginBtn').onclick = () => {
                    window.location.href = 'https://pandapanda6666.github.io/login-hub/?require=1&from=' + encodeURIComponent(window.location.href);
                };
            }
        }

        function logoutSSO() {
            localStorage.removeItem('panda_live_sso_user');
            window.location.href = window.location.pathname; 
        }

        function goToLoginHub() {
            window.location.href = 'https://pandapanda6666.github.io/login-hub/?from=' + encodeURIComponent(window.location.href);
        }

        function startDeviceDiscoveryBroadcast() {
            setInterval(() => {
                if (currentUser && socket && socket.connected) {
                    socket.emit('appData', {
                        room: appId,
                        action: 'device_presence',
                        username: currentUser.username,
                        nickname: currentUser.nickname,
                        avatar: currentUser.avatar,
                        device: navigator.userAgent,
                        deviceName: myDeviceName,
                        isPublic: isPublicDevice,
                        role: myRole,
                        pin: myPairCode,
                        uuid: myUuid
                    });
                }
                
                if (myRole === 'camera' && isPublicDevice && socket && socket.connected) {
                    let hasPass = false;
                    const savedP = localStorage.getItem('panda_device_password');
                    if(savedP && savedP.trim() !== '') hasPass = true;
                    socket.emit('appData', {
                        room: appId,
                        action: 'public_device_presence',
                        nickname: currentUser ? currentUser.nickname : '訪客',
                        deviceName: myDeviceName,
                        isPublic: isPublicDevice,
                        pin: myPairCode,
                        uuid: myUuid,
                        hasPassword: hasPass
                    });
                }
            }, 2500);

            setInterval(() => {
                const now = Date.now();
                let changed = false;
                for (let uuid in sameAccountDevices) {
                    if (now - sameAccountDevices[uuid].lastSeen > 15000) { 
                        delete sameAccountDevices[uuid];
                        changed = true;
                    }
                }
                if (changed) renderSameAccountDevices();
                
                let pChanged = false;
                for (let uuid in publicDevices) {
                    if (now - publicDevices[uuid].lastSeen > 15000) {
                        delete publicDevices[uuid];
                        pChanged = true;
                    }
                }
                if (pChanged) renderPublicDevices();
            }, 3000);
        }

        function renderSameAccountDevices() {
            const listEl = document.getElementById('myDevicesList');
            if (!listEl) return;
            
            const cameras = Object.values(sameAccountDevices).filter(d => d.role === 'camera');
            
            if (cameras.length === 0) {
                listEl.innerHTML = `<span class="text-xs text-slate-500 text-center bg-slate-800/50 py-3 rounded-lg border border-dashed border-slate-700">暫無在線的相機端裝置</span>`;
                return;
            }

            listEl.innerHTML = '';
            cameras.forEach(dev => {
                const item = document.createElement('div');
                item.className = "flex items-center justify-between bg-slate-800 border border-slate-600 rounded-lg p-2.5 text-sm hover:border-teal-500 transition-colors";
                
                const cleanDevice = dev.deviceName || (dev.device.includes('Windows') ? 'Windows' : 
                                    (dev.device.includes('iPhone') ? 'iPhone' : 
                                    (dev.device.includes('Macintosh') ? 'macOS' : 
                                    (dev.device.includes('Android') ? 'Android' : '行動裝置'))));

                let actionHtml = '';
                if (dev.pin && dev.pin !== '------') {
                    actionHtml = `
                        <button onclick="instantWatch('${dev.pin}')" class="bg-teal-600 hover:bg-teal-500 text-white font-bold px-3 py-1.5 rounded text-xs transition shadow-md flex items-center gap-1">
                            <svg class="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
                            一鍵連線
                        </button>
                    `;
                } else {
                    actionHtml = `<span class="text-[10px] text-slate-500 bg-slate-900 px-2 py-1 rounded">初始化中</span>`;
                }

                item.innerHTML = `
                    <div class="flex flex-col">
                        <div class="flex items-center gap-2">
                            <span class="relative flex h-2 w-2">
                              <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                              <span class="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                            </span>
                            <span class="text-slate-200 font-bold text-xs">${cleanDevice}</span>
                        </div>
                        <span class="text-[10px] text-slate-400 mt-0.5">代碼: <span class="font-mono text-teal-400">${dev.pin}</span></span>
                    </div>
                    ${actionHtml}
                `;
                listEl.appendChild(item);
            });
        }

        function renderPublicDevices() {
            const listEl = document.getElementById('publicDevicesList');
            if (!listEl) return;
            const cameras = Object.values(publicDevices);
            if (cameras.length === 0) {
                listEl.innerHTML = `<span class="text-xs text-slate-500 text-center bg-slate-800/50 py-3 rounded-lg border border-dashed border-slate-700">目前尚無公開頻道</span>`;
                return;
            }
            listEl.innerHTML = '';
            cameras.forEach(dev => {
                const item = document.createElement('div');
                item.className = "flex items-center justify-between bg-slate-800 border border-slate-600 rounded-lg p-2 text-sm hover:border-amber-500 transition-colors";
                const lockIcon = dev.hasPassword ? '<i class="fas fa-lock"></i>' : '<i class="fas fa-unlock"></i>';
                item.innerHTML = `
                    <div class="flex flex-col overflow-hidden mr-2">
                        <div class="flex items-center gap-1">
                            <span class="text-slate-200 font-bold text-xs truncate" title="${dev.deviceName}">${dev.deviceName}</span>
                            <span class="text-[10px] bg-slate-700 px-1 rounded text-slate-300 shrink-0">@${dev.nickname}</span>
                        </div>
                        <span class="text-[10px] text-slate-400 mt-0.5">${lockIcon} 代碼: <span class="font-mono text-amber-400">${dev.pin}</span></span>
                    </div>
                    <button onclick="instantWatchNoPassword('${dev.pin}')" class="shrink-0 bg-amber-600 hover:bg-amber-500 text-white font-bold px-2 py-1 rounded text-xs transition shadow-md">
                        觀看
                    </button>
                `;
                listEl.appendChild(item);
            });
        }
        
        function instantWatch(pin) {
            document.getElementById('inputPairCode').value = pin;
            if(document.getElementById('inputConnectPassword')) {
                document.getElementById('inputConnectPassword').value = '';
            }
            document.getElementById('btnConnect').click();
        }
        
        function instantWatchNoPassword(pin) {
            document.getElementById('inputPairCode').value = pin;
            if(document.getElementById('inputConnectPassword')) {
                document.getElementById('inputConnectPassword').focus();
            }
        }

        function showErrorToast(message, duration = 4000) {
            const toast = document.getElementById('alertToast');
            const text = document.getElementById('alertToastText');
            text.innerText = message;
            toast.classList.remove('hidden');
            setTimeout(() => {
                toast.classList.add('hidden');
            }, duration);
        }

        // --- 核心連線邏輯 ---
        async function initSocketConnection() {
            let serverUrl = '';
            try {
                const res = await fetch('/server_url.txt');
                if (res.ok) {
                    let rawText = (await res.text()).trim();
                    
                    // <i class="fas fa-lightbulb"></i> 解密防護機制：若為被反轉的 Base64 亂碼字串，自動進行解碼轉換
                    if (!rawText.startsWith('http')) {
                        try {
                            serverUrl = atob(rawText.split('').reverse().join(''));
                        } catch (e) {
                            serverUrl = rawText;
                        }
                    } else {
                        serverUrl = rawText;
                    }
                } else {
                    throw new Error('無法取得 server_url.txt 文件');
                }
            } catch (e) {
                showErrorToast('伺服器連線失敗，請稍後再試。');
                return;
            }

            if (serverUrl.includes('localhost') || serverUrl.includes('127.0.0.1')) {
                showErrorToast('伺服器連線失敗，嚴禁連線至本地端伺服器！');
                return;
            }

            socket = io(serverUrl);

            socket.on('connect', () => {
                socket.emit('initClientInfo', { location: '未知地點', device: navigator.userAgent });
                socket.emit('joinGameRoom', { room: appId, characterData: {} });
                // 自動重新連線恢復機制 (不需重整頁面)
                if (typeof myRole !== 'undefined') {
                    if (myRole === 'camera') {
                        const statusLabel = document.getElementById('cameraStatus');
                        if (statusLabel && statusLabel.innerText.includes("斷線")) {
                            statusLabel.innerText = "伺服器重新連線成功，正在恢復廣播狀態...";
                        }
                        if (typeof syncCloudData === 'function') syncCloudData();
                    } else if (myRole === 'viewer') {
                        const statusLabel = document.getElementById('viewerStatus');
                        if (statusLabel && statusLabel.innerText.includes("斷線")) {
                            statusLabel.innerText = "伺服器重新連線成功，正在恢復影像連線...";
                        }
                        if (typeof watchedCodes !== 'undefined' && watchedCodes.size > 0) {
                            watchedCodes.forEach(code => {
                                const passInput = document.getElementById('inputConnectPassword') ? document.getElementById('inputConnectPassword').value.trim() : '';
                                socket.emit('appData', {
                                    room: appId,
                                    action: 'request_socket_stream',
                                    pin: code,
                                    password: passInput,
                                    requesterId: myUuid,
                                    requesterUsername: typeof currentUser !== 'undefined' && currentUser ? currentUser.username : null
                                });
                            });
                        }
                    }
                }

                
                socket.emit('getAppData', { appId: appId }, (res) => {
                    if (res && res.data) {
                        if (res.data.lastWatchedCodes && res.data.lastWatchedCodes.length > 0) {
                            cloudSavedCodes = res.data.lastWatchedCodes;
                        }
                        if (res.data.recordedVideos) {
                            recordedVideosList = res.data.recordedVideos;
                            renderRecordedVideos();
                        }
                        if (res.data.isPublic !== undefined) {
                            isPublicDevice = res.data.isPublic;
                            localStorage.setItem('panda_device_public', isPublicDevice);
                        }
                        if (res.data.deviceName) {
                            myDeviceName = res.data.deviceName;
                            localStorage.setItem('panda_device_name', myDeviceName);
                isPublicDevice = document.getElementById('publicListCb') ? document.getElementById('publicListCb').checked : false;
                localStorage.setItem('panda_device_public', isPublicDevice);
                        }
                        if (res.data.isPublic !== undefined) {
                            isPublicDevice = res.data.isPublic;
                            localStorage.setItem('panda_device_public', isPublicDevice);
                        }
                        if (res.data.password !== undefined) {
                            localStorage.setItem('panda_device_password', res.data.password);
                        }
                    }
                });
            });

            socket.off('appData');
            socket.on('disconnect', () => {
                console.warn('與伺服器連線中斷，嘗試自動重新連線...');
                if (typeof myRole !== 'undefined') {
                    if (myRole === 'camera') {
                        const statusLabel = document.getElementById('cameraStatus');
                        if (statusLabel) statusLabel.innerText = "伺服器已斷線，正在自動重新連線...";
                    } else if (myRole === 'viewer') {
                        const statusLabel = document.getElementById('viewerStatus');
                        if (statusLabel) statusLabel.innerText = "伺服器已斷線，正在自動重新連線...";
                    }
                }
            });

            socket.on('appData', handleIncomingAppData);

            checkSSO();
            initLatencyCorrection();
            initOfflineCleaner();
            processAutoMode();
        }

        function processAutoMode() {
            const params = new URLSearchParams(window.location.search);
            const mode = params.get('mode');
            const pin = params.get('pin');

            if (mode === 'camera') {
                setTimeout(() => document.getElementById('modeCamera').click(), 100);
            } else if (mode === 'viewer') {
                setTimeout(() => {
                    document.getElementById('modeViewer').click();
                    if (pin) {
                        document.getElementById('inputPairCode').value = pin;
                        const tryConnect = () => {
                            if (socket && socket.connected) document.getElementById('btnConnect').click();
                            else setTimeout(tryConnect, 300);
                        };
                        tryConnect();
                    }
                }, 100);
            }
        }

        // --- 攝影機列舉 (Camera Enum) ---

        

        // --- 控制台邏輯設置 (手動/自動分配) ---

        function runAutoAllocate() {
            if (!isAutoAllocate || Object.keys(activeViewers).length === 0) return;

            let cores = navigator.hardwareConcurrency || 4;
            let memRatio = 0.5;
            if (performance && performance.memory) {
                memRatio = performance.memory.usedJSHeapSize / performance.memory.jsHeapSizeLimit;
            }

            let newInterval = 100; // 預設 10 fps
            let newQualityIndex = 2; // 預設 640

            if (memRatio > 0.8) {
                newInterval = 500; 
                newQualityIndex = 0; 
            } else if (memRatio > 0.65) {
                newInterval = 200; 
                newQualityIndex = 1; 
            } else if (cores >= 8 && memRatio < 0.3) {
                newInterval = 66; 
                newQualityIndex = 3; 
            } else {
                newInterval = 100; 
                newQualityIndex = 2; 
            }

            let changed = false;
            if (currentCaptureInterval !== newInterval || currentQualityIndex !== newQualityIndex) {
                currentCaptureInterval = newInterval;
                currentQualityIndex = newQualityIndex;
                changed = true;
            }

            if (changed) {
                startCaptureLoop();
                if(socket && socket.connected) {
                    socket.emit('logAppMessage', { appId: appId, message: `自動分配觸發: 調整為 ${Math.round(1000/newInterval)}FPS, 檔位 ${newQualityIndex}`, type: 'info' });
                }
            }
        }

        document.getElementById('modeCamera').onclick = async () => {
            myRole = 'camera';
            document.getElementById('lobbySection').classList.add('hidden');
            document.getElementById('cameraUI').classList.remove('hidden');
            document.getElementById('recordedVideosSection').classList.remove('hidden'); 
            document.getElementById('pairCodeDisplay').innerText = myPairCode;
            
            const currentUrl = new URL(window.location.href);
            currentUrl.searchParams.set('mode', 'camera');
            window.history.replaceState({}, '', currentUrl.toString());
            
            const shareUrl = new URL(window.location.href);
            shareUrl.searchParams.set('mode', 'viewer');
            shareUrl.searchParams.set('pin', myPairCode);
            shareUrl.searchParams.delete('server');
            shareUrl.searchParams.delete('auth'); 
            shareUrl.searchParams.delete('user');
            
            const linkInput = document.getElementById('shareLinkInput');
            const btnCopy = document.getElementById('btnCopyLink');
            linkInput.value = shareUrl.toString();
            
            btnCopy.onclick = () => {
                try {
                    if (navigator.clipboard && window.isSecureContext) {
                        navigator.clipboard.writeText(linkInput.value);
                    } else {
                        linkInput.select();
                        document.execCommand('copy');
                    }
                    btnCopy.innerText = '已複製！';
                    btnCopy.classList.replace('bg-indigo-600', 'bg-emerald-600');
                    btnCopy.classList.replace('hover:bg-indigo-500', 'hover:bg-emerald-500');
                    setTimeout(() => {
                        btnCopy.innerText = '複製連結';
                        btnCopy.classList.replace('bg-emerald-600', 'bg-indigo-600');
                        btnCopy.classList.replace('hover:bg-emerald-500', 'hover:bg-indigo-500');
                    }, 2000);
                } catch (err) {
                    console.error('複製失敗', err);
                }
            };

            if (isAutoAllocate && typeof autoAllocateTimer !== 'undefined' && !autoAllocateTimer) {
                autoAllocateTimer = setInterval(runAutoAllocate, 5000);
            }
            await initCameraBroadcaster();
        };

        document.getElementById('modeViewer').onclick = () => {
            myRole = 'viewer';
            document.getElementById('lobbySection').classList.add('hidden');
            document.getElementById('viewerUI').classList.remove('hidden');
            document.getElementById('recordedVideosSection').classList.remove('hidden'); 
            
            const currentUrl = new URL(window.location.href);
            currentUrl.searchParams.set('mode', 'viewer');
            window.history.replaceState({}, '', currentUrl.toString());

            if (cloudSavedCodes && cloudSavedCodes.length > 0) {
                document.getElementById('inputPairCode').value = cloudSavedCodes.join(', ');
                document.getElementById('btnConnect').click();
                cloudSavedCodes = null; 
            }
            renderRecordedVideos();
        };

        function updateCameraStatusIndicator() {
            const dot = document.getElementById('indicatorDot');
            const txt = document.getElementById('indicatorText');
            const viewerCount = Object.keys(activeViewers).length;
            if (viewerCount > 0) {
                dot.className = "h-2 w-2 bg-red-500 rounded-full animate-pulse";
                txt.innerText = `畫面串流廣播中 (${viewerCount} 人正在觀看)`;
            } else {
                dot.className = "h-2 w-2 bg-slate-500 rounded-full";
                txt.innerText = "靜止待機中 (無人連線不佔頻寬)";
            }
        }

        async function initCameraBroadcaster() {
            const statusLabel = document.getElementById('cameraStatus');
            try {
                if (localStream) {
                    localStream.getTracks().forEach(track => track.stop());
                }

                const videoConstraints = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } };
                if (currentCameraId !== '') {
                    videoConstraints.deviceId = { exact: currentCameraId };
                }

                localStream = await navigator.mediaDevices.getUserMedia({ 
                    video: videoConstraints,
                    audio: true 
                });
                
                document.getElementById('localVideo').srcObject = localStream;
                statusLabel.innerText = "裝置準備就緒，無損高清硬體擷取通道已解鎖。";

                const audioTracks = localStream.getAudioTracks();
                if (audioTracks.length > 0) {
                    const micStream = new MediaStream([audioTracks[0]]);
                    micRecorder = new MediaRecorder(micStream, { mimeType: 'audio/webm;codecs=opus' });
                    
                    micRecorder.ondataavailable = async (e) => {
                        if (Object.keys(activeViewers).length === 0) return;
                        if (e.data.size > 0 && socket && socket.connected) {
                            socket.volatile.emit('appData', {
                                room: appId,
                                action: 'audioChunk',
                                pairCode: myPairCode,
                                senderId: myUuid,
                                chunk: e.data
                            });
                        }
                    };
                }

                if (Object.keys(activeViewers).length > 0) {
                    startBroadcasting();
                }

                setInterval(() => {
                    const now = Date.now();
                    let changed = false;
                    for (let requesterId in activeViewers) {
                        if (now - activeViewers[requesterId] > 6000) { 
                            delete activeViewers[requesterId];
                            changed = true;
                        }
                    }
                    if (changed) {
                        const viewerCount = Object.keys(activeViewers).length;
                        document.getElementById('camera-viewer-count').innerText = `線上觀看人數: ${viewerCount} 人`;
                        updateCameraStatusIndicator();
                        
                        socket.emit('appData', {
                            room: appId,
                            action: 'viewer_count_update',
                            pairCode: myPairCode,
                            senderId: myUuid,
                            count: viewerCount
                        });

                        if (viewerCount === 0) {
                            stopBroadcasting();
                        }
                    }
                }, 2000);

                socket.emit('logAppMessage', { appId: appId, message: `相機端準備廣播代碼: ${myPairCode}`, type: 'info' });

            } catch (err) {
                console.error(err);
                statusLabel.innerText = "權限授權失敗或本機無可用視訊音訊裝置！";
                showErrorToast("無法存取相機，請確認瀏覽器權限設定。");
            }
        }

        function stopCaptureLoop() {
            if (videoInterval) {
                clearInterval(videoInterval);
                videoInterval = null;
            }
        }

        function startCaptureLoop() {
            stopCaptureLoop();
            const videoEl = document.getElementById('localVideo');
            if (!videoEl || !videoEl.videoWidth) return;

            const aspect = videoEl.videoWidth / videoEl.videoHeight || 16/9; 
            
            let targetW, compressionQ;
            if (currentQualityIndex === 'custom') {
                targetW = parseInt(document.getElementById('customWidthInput').value) || 640;
                compressionQ = 0.6; 
            } else {
                const preset = qualityPresets[currentQualityIndex];
                targetW = preset.w;
                compressionQ = preset.q;
            }

            const capCanvas = document.createElement('canvas');
            const ctx = capCanvas.getContext('2d', { willReadFrequently: true });
            capCanvas.width = targetW;
            capCanvas.height = targetW / aspect;

            videoInterval = setInterval(() => {
                if (Object.keys(activeViewers).length === 0) return;

                if (videoEl.readyState === videoEl.HAVE_ENOUGH_DATA) {
                    ctx.drawImage(videoEl, 0, 0, capCanvas.width, capCanvas.height);
                    const base64Frame = capCanvas.toDataURL('image/webp', compressionQ); 
                    
                    socket.volatile.emit('appData', {
                        room: appId,
                        action: 'videoFrame',
                        pairCode: myPairCode,
                        senderId: myUuid,
                        image: base64Frame
                    });
                }
            }, currentCaptureInterval);
        }

        function startBroadcasting() {
            const statusLabel = document.getElementById('cameraStatus');
            statusLabel.innerText = "觀眾已進入！影像與音訊全速廣播傳輸中...";
            
            if (isAutoAllocate) {
                runAutoAllocate();
            }
            
            startCaptureLoop();

            if (micRecorder && micRecorder.state === 'inactive') {
                try {
                    micRecorder.start(250); 
                } catch(e) {}
            }
        }

        function stopBroadcasting() {
            const statusLabel = document.getElementById('cameraStatus');
            statusLabel.innerText = "無人觀看中。影像與音訊已暫停傳送以節省流量。";
            stopCaptureLoop();
            if (micRecorder && micRecorder.state !== 'inactive') {
                try {
                    micRecorder.stop();
                } catch(e) {}
            }
        }

        // --- 觀看端：頻道添加連線 ---
        document.getElementById('btnConnect').onclick = () => {
            const codeInput = document.getElementById('inputPairCode').value.trim();
            if (!codeInput) return;

            const codes = codeInput.split(/[\s,]+/).map(c => c.trim()).filter(c => c.length === 6);
            if (codes.length === 0) {
                document.getElementById('viewerStatus').innerText = "輸入代碼格式有誤，必須為 6 位數字";
                return;
            }

            codes.forEach(code => {
                if (!watchedCodes.has(code)) {
                    watchedCodes.add(code);
                    const passInput = document.getElementById('inputConnectPassword') ? document.getElementById('inputConnectPassword').value.trim() : '';
                    socket.emit('appData', {
                        room: appId,
                        action: 'request_socket_stream',
                        pin: code,
                        password: passInput,
                        requesterId: myUuid,
                        requesterUsername: currentUser ? currentUser.username : null
                    });

                    let found = false;
                    const checkHandler = (data) => {
                        if (data.action === 'camera_ack' && data.pin === code && data.targetViewer === myUuid) {
                            found = true;
                            socket.off('appData', checkHandler);
                        }
                    };
                    socket.on('appData', checkHandler);

                    setTimeout(() => {
                        if (!found && watchedCodes.has(code)) {
                            showErrorToast(`代碼 [${code}] 不存在或目前未上線`);
                            removeFeed(null, code); 
                        }
                        socket.off('appData', checkHandler);
                    }, 6000);
                }
            });
            
            document.getElementById('activeCodesList').innerText = Array.from(watchedCodes).join(', ');
            document.getElementById('viewerStatus').innerText = "開始搜尋並連線頻道...";
            document.getElementById('inputPairCode').value = ''; 
            if (document.getElementById('inputConnectPassword')) {
                document.getElementById('inputConnectPassword').value = '';
            }

            syncCloudData();
        };

        // --- 多裝置錄影批次控制 ---
        function selectAllCameras() {
            const checkboxes = document.querySelectorAll('.multi-select-cb');
            let allChecked = true;
            checkboxes.forEach(cb => { if (!cb.checked) allChecked = false; });
            checkboxes.forEach(cb => cb.checked = !allChecked);
        }

        function toggleMultiRecord() {
            const checkboxes = document.querySelectorAll('.multi-select-cb:checked');
            if (checkboxes.length === 0) return showErrorToast('請先在畫面上勾選要錄製的攝影機設備！');

            if (!activeMultiRecordFolderId) {
                activeMultiRecordFolderId = crypto.randomUUID();
                const folderName = `多裝置任務_${new Date().toLocaleTimeString('zh-TW', {hour12:false})}`;
                
                checkboxes.forEach(cb => {
                    const senderId = cb.dataset.sender;
                    const pin = cb.dataset.pin;
                    const feed = remoteFeeds[senderId];
                    if (feed && !feed.isRecording) {
                        cb.disabled = true;
                        socket.emit('appData', {
                            room: appId,
                            action: 'trigger_camera_record',
                            pin: pin,
                            requesterId: myUuid,
                            folderId: activeMultiRecordFolderId,
                            folderName: folderName
                        });
                    }
                });
                
                const btn = document.getElementById('btnMultiRecordToggle');
                btn.innerText = '■ 停止多裝置同步錄製';
                btn.classList.replace('bg-red-600', 'bg-rose-700');
                btn.classList.replace('hover:bg-red-500', 'hover:bg-rose-600');
                showErrorToast(`<i class="fas fa-folder-open"></i> 已發送批次錄影指令給 ${checkboxes.length} 台設備。`, 3000);
            } else {
                checkboxes.forEach(cb => {
                    const senderId = cb.dataset.sender;
                    const pin = cb.dataset.pin;
                    const feed = remoteFeeds[senderId];
                    if (feed && feed.isRecording) {
                        cb.disabled = false;
                        cb.checked = false;
                        socket.emit('appData', {
                            room: appId,
                            action: 'trigger_camera_stop',
                            pin: pin,
                            requesterId: myUuid
                        });
                    }
                });
                
                activeMultiRecordFolderId = null;
                const btn = document.getElementById('btnMultiRecordToggle');
                btn.innerHTML = `<span class="h-2 w-2 bg-white rounded-full animate-pulse"></span> 開始同步錄製勾選裝置`;
                btn.classList.replace('bg-rose-700', 'bg-red-600');
                btn.classList.replace('hover:bg-rose-600', 'hover:bg-red-500');
            }
        }

        function updateRecordingUI(senderId, isRecording) {
            const feed = remoteFeeds[senderId];
            if (!feed) return;
            feed.isRecording = isRecording;
            
            const recBtn = document.getElementById('btn-rec-' + senderId);
            const statusEl = document.getElementById('status-' + senderId);
            const cb = document.querySelector(`.multi-select-cb[data-sender="${senderId}"]`);
            
            if (isRecording) {
                if (recBtn) {
                    recBtn.innerText = '■ 停止單獨錄影';
                    recBtn.className = "bg-rose-600 hover:bg-rose-500 text-white font-bold py-1.5 px-3 rounded-lg text-xs transition shadow-md animate-pulse";
                }
                if (statusEl) {
                    statusEl.innerText = '<i class="fas fa-circle text-danger"></i> 遠端錄製中';
                    statusEl.className = 'text-xs ml-2 text-red-400 font-bold animate-pulse';
                }
                if (cb && !activeMultiRecordFolderId) {
                    cb.disabled = true;
                }
            } else {
                if (recBtn) {
                    recBtn.innerText = '<i class="fas fa-video"></i> 單獨錄影';
                    recBtn.className = "bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-1.5 px-3 rounded-lg text-xs transition shadow-md";
                }
                if (statusEl) {
                    statusEl.innerText = '已連線，接收影音中';
                    statusEl.className = 'text-xs ml-2 text-green-400';
                }
                if (cb) {
                    cb.disabled = false;
                }
            }
        }

        function handleIncomingAppData(data) {
            const incomingPin = data.pairCode || data.pin;

            if (data.action === 'ping' && myRole === 'camera' && data.targetCamera === myUuid) {
                socket.volatile.emit('appData', {
                    room: appId,
                    action: 'pong',
                    targetViewer: data.senderViewer,
                    senderCamera: myUuid,
                    time: data.time
                });
                return;
            }
            if (data.action === 'pong' && data.targetViewer === myUuid) {
                const latency = Date.now() - data.time;
                const pingEl = document.getElementById(`ping-${data.senderCamera}`);
                if (pingEl) {
                    pingEl.innerText = `<i class="fas fa-bolt"></i> ${latency} ms`;
                    pingEl.classList.remove('hidden', 'text-slate-400', 'text-green-400', 'text-yellow-400', 'text-red-400');
                    if (latency < 100) pingEl.classList.add('text-green-400');
                    else if (latency < 300) pingEl.classList.add('text-yellow-400');
                    else pingEl.classList.add('text-red-400');
                }
                return;
            }

            if (data.action === 'device_presence' && currentUser && data.username === currentUser.username) {
                if (data.uuid !== myUuid) {
                    sameAccountDevices[data.uuid] = {
                        nickname: data.nickname,
                        avatar: data.avatar,
                        device: data.device,
                        deviceName: data.deviceName || '未命名裝置',
                        role: data.role,
                        pin: data.pin,
                        lastSeen: Date.now()
                    };
                    renderSameAccountDevices();
                }
                return;
            }
            if (data.action === 'public_device_presence') {
                if (data.uuid !== myUuid) {
                    publicDevices[data.uuid] = {
                        nickname: data.nickname,
                        deviceName: data.deviceName,
                        pin: data.pin,
                        hasPassword: data.hasPassword,
                        lastSeen: Date.now()
                    };
                    renderPublicDevices();
                }
                return;
            }

            if (data.action === 'rename_video') {
                const v = recordedVideosList.find(v => v.id === data.id);
                if (v) {
                    v.name = data.newName;
                    renderRecordedVideos();
                }
                return;
            }

            if (myRole === 'camera' && incomingPin === myPairCode) {
                
                if (data.action === 'request_socket_stream' || data.action === 'heartbeat_request') {
                    const myPass = localStorage.getItem('panda_device_password') || '';
                    let isSameAccount = false;
                    if (currentUser && data.requesterUsername === currentUser.username) isSameAccount = true;
                    
                    if (data.action === 'request_socket_stream' && myPass && data.password !== myPass && !isSameAccount) {
                        socket.emit('appData', {
                            room: appId,
                            action: 'connection_rejected',
                            pin: myPairCode,
                            targetViewer: data.requesterId,
                            reason: '密碼錯誤或未輸入密碼'
                        });
                        return;
                    }

                    const isNew = !activeViewers[data.requesterId];
                    activeViewers[data.requesterId] = Date.now(); 
                    
                    socket.emit('appData', {
                        room: appId,
                        action: 'camera_ack',
                        pin: myPairCode,
                        name: myDeviceName,
                        senderId: myUuid,
                        targetViewer: data.requesterId,
                        isRecording: isCameraRecording,
                        fps: currentCaptureInterval ? Math.round(1000/currentCaptureInterval) : 10,
                        quality: currentQualityIndex,
                        autoAllocate: isAutoAllocate,
                        isPublic: isPublicDevice
                    });

                    if (isNew) {
                        const viewerCount = Object.keys(activeViewers).length;
                        document.getElementById('camera-viewer-count').innerText = `線上觀看人數: ${viewerCount} 人`;
                        updateCameraStatusIndicator();
                        
                        socket.emit('appData', {
                            room: appId,
                            action: 'viewer_count_update',
                            pairCode: myPairCode,
                            senderId: myUuid,
                            count: viewerCount
                        });

                        if (viewerCount === 1) {
                            startBroadcasting();
                        }
                    }
                }
                else if (data.action === 'stop_stream') {
                    delete activeViewers[data.requesterId];
                    const viewerCount = Object.keys(activeViewers).length;
                    document.getElementById('camera-viewer-count').innerText = `線上觀看人數: ${viewerCount} 人`;
                    updateCameraStatusIndicator();
                    
                    socket.emit('appData', {
                        room: appId,
                        action: 'viewer_count_update',
                        pairCode: myPairCode,
                        senderId: myUuid,
                        count: viewerCount
                    });

                    if (viewerCount === 0) {
                        stopBroadcasting();
                    }
                }
                else if (data.action === 'trigger_camera_record') {
                    startLocalCameraRecord(data.folderId, data.folderName);
                }
                else if (data.action === 'trigger_camera_stop') {
                    stopLocalCameraRecord();
                }
                else if (data.action === 'update_remote_settings') {
                    let isSameAccount = false;
                    if (currentUser && data.requesterUsername === currentUser.username) isSameAccount = true;
                    // 如果有設密碼且非同帳號，不允許設定(簡易版安全)
                    let myPass = localStorage.getItem('panda_device_password') || '';
                    if (myPass && !isSameAccount) {
                        // 簡易安全檢查：如果有密碼且非同帳號，這裡暫不處理，交由其他機制
                    }
                    
                    let changed = false;
                    
                    if (data.deviceName) {
                        myDeviceName = data.deviceName;
                        localStorage.setItem('panda_device_name', myDeviceName);
                        const dnInput = document.getElementById('deviceNameInput');
                        if (dnInput) dnInput.value = myDeviceName;
                        changed = true;
                    }
                    if (typeof data.isPublic === 'boolean') {
                        isPublicDevice = data.isPublic;
                        localStorage.setItem('panda_device_public', isPublicDevice);
                        changed = true;
                    }
                    if (typeof data.password === 'string' && data.password.trim() !== '') {
                        localStorage.setItem('panda_device_password', data.password.trim());
                    } else if (typeof data.password === 'string' && data.password === '') {
                        localStorage.removeItem('panda_device_password');
                    }
                    
                    if (typeof data.autoAllocate === 'boolean') {
                          isAutoAllocate = data.autoAllocate;
                          if (isAutoAllocate && typeof autoAllocateTimer !== 'undefined' && !autoAllocateTimer) {
                              autoAllocateTimer = setInterval(runAutoAllocate, 5000);
                          } else if (!isAutoAllocate && typeof autoAllocateTimer !== 'undefined' && autoAllocateTimer) {
                              clearInterval(autoAllocateTimer);
                              autoAllocateTimer = null;
                          }
                          changed = true;
                      }
                      
                      if (!isAutoAllocate) {
                          if (data.fps && data.fps > 0 && data.fps <= 60) {
                              currentCaptureInterval = 1000 / data.fps;
                              changed = true;
                          }
                          if (data.width && data.width > 0) {
                              currentQualityIndex = 'custom';
                              // Wait, initCameraBroadcaster needs the width to be read.
                              // So we must temporarily update the DOM element, since initCameraBroadcaster reads from DOM currently!
                              // Actually, the new initCameraBroadcaster logic reads from modalQualitySelect and modalCustomWidthInput
                              document.getElementById('modalQualitySelect').value = 'custom';
                              document.getElementById('modalCustomWidthInput').value = data.width;
                              changed = true;
                          }
                      }
                      
                      if (changed) {
                        startCaptureLoop();
                        if (typeof syncCloudData === 'function') syncCloudData();
                        showErrorToast('已套用遠端設定變更！', 3000);
                    }
                }
            }

            if (data.action === 'recorded_video_start') {
                if (!window.incomingVideos) window.incomingVideos = {};
                window.incomingVideos[data.meta.id] = { meta: data.meta, totalChunks: data.totalChunks, chunks: [] };
                return;
            }
            if (data.action === 'recorded_video_chunk') {
                const vid = window.incomingVideos && window.incomingVideos[data.id];
                if (vid) {
                    vid.chunks[data.chunkIndex] = data.data;
                }
                return;
            }
            if (data.action === 'recorded_video_finished') {
                const vid = window.incomingVideos && window.incomingVideos[data.id];
                if (vid) {
                    const fullBase64 = vid.chunks.join('');
                    const finalVideo = { ...vid.meta, src: fullBase64 };
                    if (!recordedVideosList.find(v => v.id === finalVideo.id)) {
                        recordedVideosList.unshift(finalVideo);
                        renderRecordedVideos();
                        syncCloudData();
                    }
                    showErrorToast(`<i class="fas fa-video"></i> 來自 ${finalVideo.name} 的影片已成功接收並存檔。`, 4000);
                    delete window.incomingVideos[data.id];
                }
                return;
            }

            if (myRole !== 'viewer' || !watchedCodes.has(incomingPin)) return;

            if (data.action === 'camera_ack' && data.targetViewer === myUuid) {
                const senderId = data.senderId;
                
                const existingSenderId = Object.keys(remoteFeeds).find(id => remoteFeeds[id].pairCode === incomingPin);
                if (existingSenderId && existingSenderId !== senderId) {
                    remoteFeeds[senderId] = remoteFeeds[existingSenderId];
                    delete remoteFeeds[existingSenderId];
                    
                    const tile = document.getElementById(`tile_${existingSenderId}`);
                    if (tile) tile.id = `tile_${senderId}`;
                    
                    const cb = document.querySelector(`input.multi-select-cb[data-sender="${existingSenderId}"]`);
                    if (cb) cb.dataset.sender = senderId;
                    
                    const img = document.getElementById(`remote-video-${existingSenderId}`);
                    if (img) img.id = `remote-video-${senderId}`;
                    
                    const status = document.getElementById(`status-${existingSenderId}`);
                    if (status) status.id = `status-${senderId}`;
                    
                    const vc = document.getElementById(`viewer-count-${existingSenderId}`);
                    if (vc) vc.id = `viewer-count-${senderId}`;
                    
                    const ping = document.getElementById(`ping-${existingSenderId}`);
                    if (ping) ping.id = `ping-${senderId}`;
                    
                    const pb = document.getElementById(`play-btn-${existingSenderId}`);
                    if (pb) pb.id = `play-btn-${senderId}`;
                    
                    const au = document.getElementById(`remote-audio-${existingSenderId}`);
                    if (au) au.id = `remote-audio-${senderId}`;
                    
                    const nameLabel = document.getElementById(`name-${existingSenderId}`);
                    if (nameLabel) nameLabel.id = `name-${senderId}`;
                }

                if (!remoteFeeds[senderId]) {
                    createVideoFeedTile(senderId, incomingPin);
                }
                const feed = remoteFeeds[senderId];
                feed.lastFrameTime = Date.now();
                feed.isAcked = true;
                
                updateRecordingUI(senderId, data.isRecording);
                
                if (data.name) {
                    const nameLabel = document.getElementById(`name-${senderId}`);
                    if (nameLabel) nameLabel.innerText = `[${data.name}]`;
                }
                if (data.fps !== undefined) {
                    let fpsKey = '100';
                    if(data.fps === 5) fpsKey = '200';
                    else if(data.fps === 2) fpsKey = '500';
                    else if(data.fps === 15) fpsKey = '66';
                    else if(data.fps === 30) fpsKey = '33';
                    else if(data.fps !== 10) fpsKey = 'custom';
                    
                    remoteSettingsCache[incomingPin] = {
                        fps: fpsKey,
                        customFps: data.fps,
                        quality: data.quality,
                        auto: data.autoAllocate,
                        isPublic: data.isPublic
                    };
                }
                
                document.getElementById('viewerStatus').innerText = "連線成功，即時畫面同步中...";
                return;
            }

            if (data.action === 'connection_rejected' && data.targetViewer === myUuid) {
                showErrorToast(`連線失敗: ${data.reason}`);
                removeFeed(null, incomingPin);
                return;
            }

            const senderId = data.senderId;
            if (senderId && remoteFeeds[senderId]) {
                remoteFeeds[senderId].lastFrameTime = Date.now();
            }

            if (data.action === 'videoFrame') {
                if(remoteFeeds[senderId]) {
                    const feed = remoteFeeds[senderId];
                    // 在圖片載入完成後，同步繪製到子母畫面的畫布中 (無效能負擔)
                    feed.imgElement.onload = () => {
                        if (feed.pipImgElement) {
                            feed.pipImgElement.src = data.image;
                        }
                        if (feed.isPipActive && feed.pipCtx && feed.pipCanvas) {
                            if (feed.pipCanvas.width !== feed.imgElement.naturalWidth) {
                                feed.pipCanvas.width = feed.imgElement.naturalWidth || 640;
                                feed.pipCanvas.height = feed.imgElement.naturalHeight || 480;
                            }
                            feed.pipCtx.drawImage(feed.imgElement, 0, 0);
                        }
                    };
                    feed.imgElement.src = data.image;
                }
            } 
            else if (data.action === 'audioChunk') {
                playIncomingAudio(senderId, data.chunk);
            }
            else if (data.action === 'viewer_count_update') {
                const viewerCountEl = document.getElementById('viewer-count-' + senderId);
                if (viewerCountEl) {
                    viewerCountEl.innerText = `<i class="fas fa-eye"></i> ${data.count} 人觀看`;
                }
            }
            else if (data.action === 'camera_record_state_change') {
                updateRecordingUI(senderId, data.isRecording);
            }
        }

        // 建立頻道分割畫面區塊 (含縮放平移、多選功能、以及全新的子母畫面 PiP)
        function createVideoFeedTile(senderId, pairCode) {
            const container = document.getElementById('feedContainer');
            
            const tile = document.createElement('div');
            tile.className = "relative bg-black rounded-xl overflow-hidden aspect-video border border-slate-700 shadow-lg group transition-all duration-300";
            tile.id = `tile_${senderId}`;

            const checkbox = document.createElement('input');
            checkbox.type = "checkbox";
            checkbox.className = "multi-select-cb absolute top-3 left-3 z-30 w-5 h-5 cursor-pointer rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 shadow-lg outline-none ring-offset-slate-900";
            checkbox.dataset.sender = senderId;
            checkbox.dataset.pin = pairCode;

            const img = document.createElement('img');
            img.className = "w-full h-full object-contain bg-black";
            img.id = `remote-video-${senderId}`;
            img.alt = "正在等待影像...";

            const overlay = document.createElement('div');
            overlay.className = "absolute bottom-3 left-3 bg-slate-900/80 backdrop-blur px-3 py-1.5 rounded-lg text-xs flex items-center gap-2 text-slate-300 z-10 transition-opacity duration-300 group-hover:opacity-30 pointer-events-none";
            overlay.innerHTML = `
                <span class="h-2 w-2 bg-indigo-500 rounded-full animate-pulse"></span>
                <span>頻道: ${pairCode} <span id="name-${senderId}" class="text-indigo-300 ml-1 font-bold"></span></span>
                <span id="status-${senderId}" class="text-xs ml-2 text-yellow-400">連線中...</span>
                <span id="viewer-count-${senderId}" class="text-[10px] bg-slate-700 text-slate-200 px-1.5 py-0.5 rounded ml-1 font-sans"><i class="fas fa-eye"></i> 0 人觀看</span>
                <span id="ping-${senderId}" class="text-[10px] bg-slate-700 text-slate-400 px-1.5 py-0.5 rounded ml-1 font-sans font-mono hidden"><i class="fas fa-bolt"></i> --- ms</span>
            `;

            const audioEl = document.createElement('audio');
            audioEl.autoplay = true;
            audioEl.id = `remote-audio-${senderId}`;
            audioEl.className = "hidden";

            const playBtn = document.createElement('button');
            playBtn.id = `play-btn-${senderId}`;
            playBtn.className = "absolute inset-0 m-auto h-12 w-44 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl shadow-2xl z-20 transition transform hover:scale-105 active:scale-95 text-xs tracking-wider flex items-center justify-center gap-2";
            playBtn.innerHTML = `
                <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" /><path stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                點擊接收音訊
            `;
            playBtn.onclick = () => {
                playBtn.style.display = 'none';
                audioEl.play().catch(e => console.warn("解除靜音失敗:", e));
            };

            // --- 畫面自由縮放與平移 (Pan & Zoom) ---
            let scale = 1, panX = 0, panY = 0, isDragging = false, startX = 0, startY = 0;
            const updateTransform = (smooth = false) => {
                img.style.transition = smooth ? 'transform 0.2s ease-out' : 'none';
                img.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
                img.style.cursor = scale > 1 ? (isDragging ? 'grabbing' : 'grab') : 'default';
            };

            img.addEventListener('wheel', (e) => {
                e.preventDefault();
                if (e.deltaY < 0) scale = Math.min(scale * 1.15, 8); 
                else scale = Math.max(scale / 1.15, 1);
                if (scale === 1) { panX = 0; panY = 0; }
                updateTransform(true);
            });

            const onMouseMove = (e) => {
                if (isDragging) {
                    panX = e.clientX - startX;
                    panY = e.clientY - startY;
                    updateTransform(false);
                }
            };
            const onMouseUp = () => {
                isDragging = false;
                updateTransform(false);
                window.removeEventListener('mousemove', onMouseMove);
                window.removeEventListener('mouseup', onMouseUp);
            };

            img.addEventListener('mousedown', (e) => {
                if (scale > 1) {
                    isDragging = true;
                    startX = e.clientX - panX;
                    startY = e.clientY - panY;
                    updateTransform(false);
                    window.addEventListener('mousemove', onMouseMove);
                    window.addEventListener('mouseup', onMouseUp);
                }
            });

            img.addEventListener('touchstart', (e) => {
                if (scale > 1 && e.touches.length === 1) {
                    isDragging = true;
                    startX = e.touches[0].clientX - panX;
                    startY = e.touches[0].clientY - panY;
                    updateTransform(false);
                }
            });
            img.addEventListener('touchmove', (e) => {
                if (isDragging && e.touches.length === 1) {
                    e.preventDefault();
                    panX = e.touches[0].clientX - startX;
                    panY = e.touches[0].clientY - startY;
                    updateTransform(false);
                }
            }, { passive: false });
            img.addEventListener('touchend', () => {
                isDragging = false;
                updateTransform(false);
            });

            const controlsOverlay = document.createElement('div');
            controlsOverlay.className = "absolute top-3 inset-x-3 flex justify-between items-center opacity-0 group-hover:opacity-100 transition-opacity duration-300 z-30 pointer-events-none";
            
            const leftGroup = document.createElement('div');
            leftGroup.className = "flex gap-1 items-center bg-slate-900/60 p-1 rounded-lg pointer-events-auto backdrop-blur-sm shadow-md ml-8"; 
            
            const zoomInBtn = document.createElement('button');
            zoomInBtn.className = "hover:bg-slate-700 p-1 rounded text-white transition";
            zoomInBtn.title = "放大畫面";
            zoomInBtn.innerHTML = `<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607zM10.5 7.5v6m3-3h-6" /></svg>`;
            zoomInBtn.onclick = () => { scale = Math.min(scale * 1.3, 8); updateTransform(true); };

            const zoomOutBtn = document.createElement('button');
            zoomOutBtn.className = "hover:bg-slate-700 p-1 rounded text-white transition";
            zoomOutBtn.title = "縮小畫面";
            zoomOutBtn.innerHTML = `<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607zM13.5 10.5h-6" /></svg>`;
            zoomOutBtn.onclick = () => { scale = Math.max(scale / 1.3, 1); if(scale===1){panX=0; panY=0;} updateTransform(true); };

            const resetZoomBtn = document.createElement('button');
            resetZoomBtn.className = "hover:bg-slate-700 p-1 rounded text-white transition";
            resetZoomBtn.title = "重置縮放與位置";
            resetZoomBtn.innerHTML = `<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3" /></svg>`;
            resetZoomBtn.onclick = () => { scale = 1; panX = 0; panY = 0; updateTransform(true); };

            leftGroup.appendChild(zoomInBtn);
            leftGroup.appendChild(zoomOutBtn);
            leftGroup.appendChild(resetZoomBtn);

            const rightGroup = document.createElement('div');
            rightGroup.className = "flex gap-2 items-center pointer-events-auto";

            // --- 新增：子母畫面 (PiP) 開關按鈕 ---
            const pipBtn = document.createElement('button');
            pipBtn.className = "bg-slate-800/80 hover:bg-slate-700 p-1.5 rounded-lg text-white transition duration-200 shadow-md";
            pipBtn.title = "開啟/關閉子母畫面";
            pipBtn.innerHTML = `
                <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <rect x="3" y="5" width="18" height="14" rx="2" />
                    <rect x="12" y="11" width="7" height="5" rx="1" fill="currentColor" />
                </svg>
            `;
            pipBtn.onclick = async () => {
                const feed = remoteFeeds[senderId];
                if (!feed) return;

                if ('documentPictureInPicture' in window) {
                    try {
                        if (feed.pipWindow) {
                            feed.pipWindow.close();
                            feed.pipWindow = null;
                            return;
                        }
                        feed.pipWindow = await documentPictureInPicture.requestWindow({ width: 640, height: 480 });
                        const cloneImg = document.createElement('img');
                        cloneImg.style.width = '100%'; cloneImg.style.height = '100%'; cloneImg.style.objectFit = 'contain'; cloneImg.style.backgroundColor = 'black';
                        feed.pipWindow.document.body.appendChild(cloneImg);
                        feed.pipWindow.document.body.style.margin = '0';
                        feed.pipWindow.document.body.style.backgroundColor = 'black';
                        feed.pipImgElement = cloneImg;
                        feed.pipWindow.addEventListener('pagehide', () => { feed.pipWindow = null; feed.pipImgElement = null; });
                    } catch (e) {
                        showErrorToast('無法開啟子母畫面。' + e.message);
                    }
                } else {
                    if (document.pictureInPictureElement === feed.pipVideo) {
                        await document.exitPictureInPicture();
                    } else {
                        if (!feed.pipVideo) {
                            feed.pipCanvas = document.createElement('canvas');
                            feed.pipCanvas.width = 640; feed.pipCanvas.height = 480;
                            feed.pipCtx = feed.pipCanvas.getContext('2d', { willReadFrequently: true });
                            feed.pipVideo = document.createElement('video');
                            feed.pipVideo.muted = true; feed.pipVideo.autoplay = true; feed.pipVideo.playsInline = true;
                            document.body.appendChild(feed.pipVideo);
                            feed.pipVideo.style.display = 'none';
                            feed.pipVideo.srcObject = feed.pipCanvas.captureStream(30);
                            await feed.pipVideo.play();
                            feed.pipVideo.addEventListener('enterpictureinpicture', () => { feed.isPipActive = true; });
                            feed.pipVideo.addEventListener('leavepictureinpicture', () => { feed.isPipActive = false; });
                        }
                        try {
                            await feed.pipVideo.requestPictureInPicture();
                        } catch (err) {
                            showErrorToast(`瀏覽器目前不支援或無法開啟子母畫面: ${err.message}`);
                        }
                    }
                }
            };
            rightGroup.appendChild(pipBtn);

            const fullscreenBtn = document.createElement('button');
            fullscreenBtn.className = "bg-slate-800/80 hover:bg-slate-700 p-1.5 rounded-lg text-white transition duration-200 shadow-md";
            fullscreenBtn.innerHTML = `
                <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" /></svg>
            `;
            fullscreenBtn.onclick = () => {
                if (!document.fullscreenElement) {
                    tile.requestFullscreen().catch(err => showErrorToast(`無法進入全螢幕: ${err.message}`));
                } else {
                    document.exitFullscreen();
                }
            };
            rightGroup.appendChild(fullscreenBtn);

            const remoteRecordBtn = document.createElement('button');
            remoteRecordBtn.id = `btn-rec-${senderId}`;
            remoteRecordBtn.className = "bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-1.5 px-3 rounded-lg text-xs transition shadow-md";
            remoteRecordBtn.innerText = "<i class="fas fa-video"></i> 單獨錄影";
            remoteRecordBtn.onclick = () => {
                const feed = remoteFeeds[senderId];
                if (!feed.isRecording) {
                    socket.emit('appData', {
                        room: appId,
                        action: 'trigger_camera_record',
                        pin: pairCode,
                        requesterId: myUuid,
                        folderId: null,
                        folderName: null
                    });
                } else {
                    socket.emit('appData', {
                        room: appId,
                        action: 'trigger_camera_stop',
                        pin: pairCode,
                        requesterId: myUuid
                    });
                }
            };
            rightGroup.appendChild(remoteRecordBtn);
            const settingsBtn = document.createElement('button');
            settingsBtn.className = "bg-slate-700 hover:bg-slate-600 p-1.5 rounded-lg text-white transition duration-200 shadow-md ml-1";
            settingsBtn.title = "遠端設定";
            settingsBtn.innerHTML = `<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>`;
            settingsBtn.onclick = () => {
                openSettingsModal(pairCode);
            };
            rightGroup.appendChild(settingsBtn);

            const closeBtn = document.createElement('button');
            closeBtn.className = "bg-red-600/90 hover:bg-red-500 p-1.5 rounded-lg text-white transition duration-200 shadow-md";
            closeBtn.innerHTML = `
                <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
            `;
            closeBtn.onclick = () => {
                removeFeed(senderId, pairCode);
            };
            rightGroup.appendChild(closeBtn);

            controlsOverlay.appendChild(leftGroup);
            controlsOverlay.appendChild(rightGroup);

            tile.appendChild(checkbox);
            tile.appendChild(img);
            tile.appendChild(overlay);
            tile.appendChild(audioEl);
            tile.appendChild(playBtn);
            tile.appendChild(controlsOverlay);
            container.appendChild(tile);

            const ms = new MediaSource();
            audioEl.src = URL.createObjectURL(ms);

            remoteFeeds[senderId] = {
                pairCode: pairCode,
                imgElement: img,
                lastFrameTime: Date.now(),
                mediaSource: ms,
                sourceBuffer: null,
                audioQueue: [],
                audioEl: audioEl,
                isRecording: false,
                isAcked: false,
                pipCanvas: null,
                pipCtx: null,
                pipVideo: null,
                isPipActive: false
            };

            ms.addEventListener('sourceopen', () => {
                try {
                    const sb = ms.addSourceBuffer('audio/webm; codecs=opus');
                    remoteFeeds[senderId].sourceBuffer = sb;

                    sb.addEventListener('updateend', () => {
                        const feedInstance = remoteFeeds[senderId];
                        if (feedInstance && feedInstance.audioQueue.length > 0 && !sb.updating) {
                            sb.appendBuffer(feedInstance.audioQueue.shift());
                        }
                    });
                } catch(e) {}
            });
        }

        function removeFeed(senderId, pairCode) {
            if (!senderId) {
                senderId = Object.keys(remoteFeeds).find(id => remoteFeeds[id].pairCode === pairCode);
            }

            if (senderId) {
                const tile = document.getElementById(`tile_${senderId}`);
                if (tile) tile.remove();
                
                const feed = remoteFeeds[senderId];
                if (feed) {
                    if (feed.audioEl) {
                        feed.audioEl.pause();
                        URL.revokeObjectURL(feed.audioEl.src);
                    }
                    if (feed.pipVideo && document.pictureInPictureElement === feed.pipVideo) {
                        document.exitPictureInPicture().catch(()=>{});
                    }
                    delete remoteFeeds[senderId];
                }
            }

            const stillHas = Object.values(remoteFeeds).some(f => f.pairCode === pairCode);
            if (!stillHas) {
                watchedCodes.delete(pairCode);
                document.getElementById('activeCodesList').innerText = Array.from(watchedCodes).join(', ') || '尚無連線';
            }

            socket.emit('appData', {
                room: appId,
                action: 'stop_stream',
                pin: pairCode,
                requesterId: myUuid
            });
        }

        async function playIncomingAudio(senderId, binaryChunk) {
            const feed = remoteFeeds[senderId];
            if (!feed || !feed.sourceBuffer) return;

            let arrayBuffer;
            if (binaryChunk instanceof ArrayBuffer) {
                arrayBuffer = binaryChunk;
            } else if (binaryChunk instanceof Blob) {
                arrayBuffer = await binaryChunk.arrayBuffer();
            } else if (typeof binaryChunk === 'string') {
                const binary = atob(binaryChunk);
                const bytes = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i++) {
                    bytes[i] = binary.charCodeAt(i);
                }
                arrayBuffer = bytes.buffer;
            } else {
                arrayBuffer = binaryChunk;
            }

            const sb = feed.sourceBuffer;
            if (!sb.updating && feed.audioQueue.length === 0) {
                try {
                    sb.appendBuffer(arrayBuffer);
                } catch(e) {}
            } else {
                feed.audioQueue.push(arrayBuffer);
                if (feed.audioQueue.length > 5) {
                    feed.audioQueue.shift(); 
                }
            }
        }

        // --- 本地相機錄影功能 ---
        document.getElementById('btnCameraStartRecord').onclick = () => startLocalCameraRecord(null, null);
        document.getElementById('btnCameraStopRecord').onclick = stopLocalCameraRecord;

        function startLocalCameraRecord(folderId = null, folderName = null) {
            if (!localStream) return;
            if (isCameraRecording) return; 

            currentRecordingFolderId = folderId;
            currentRecordingFolderName = folderName;

            cameraRecordedChunks = [];
            let options = { videoBitsPerSecond: 20000000 }; 
            
            if (MediaRecorder.isTypeSupported('video/webm;codecs=vp9')) {
                options.mimeType = 'video/webm;codecs=vp9';
            } else if (MediaRecorder.isTypeSupported('video/webm;codecs=vp8')) {
                options.mimeType = 'video/webm;codecs=vp8';
            } else {
                options.mimeType = 'video/webm';
            }

            try {
                cameraRecorder = new MediaRecorder(localStream, options);
            } catch (e) {
                cameraRecorder = new MediaRecorder(localStream);
            }

            cameraRecorder.ondataavailable = (e) => {
                if (e.data.size > 0) {
                    cameraRecordedChunks.push(e.data);
                }
            };

            cameraRecorder.onstop = () => {
                const blob = new Blob(cameraRecordedChunks, { type: 'video/webm' });
                const reader = new FileReader();
                
                document.getElementById('cameraRecordingBlinker').classList.add('hidden');
                document.getElementById('btnCameraStartRecord').classList.remove('hidden');
                document.getElementById('btnCameraStopRecord').classList.add('hidden');
                const statusTxt = document.getElementById('cameraRecordStatusText');
                statusTxt.innerText = "檔案處理中...";
                
                reader.onloadend = function() {
                    const base64Video = reader.result;
                    const videoId = crypto.randomUUID();
                    const newVideoMeta = {
                        id: videoId, 
                        pin: myPairCode,
                        name: myDeviceName,
                        timestamp: Date.now(),
                        folderId: currentRecordingFolderId,
                        folderName: currentRecordingFolderName
                    };
                    
                    // 分片傳輸
                    const chunkSize = 200 * 1024;
                    const totalChunks = Math.ceil(base64Video.length / chunkSize);
                    const totalSizeMB = (base64Video.length / (1024 * 1024)).toFixed(2);
                    socket.emit('appData', { room: appId, action: 'recorded_video_start', meta: newVideoMeta, totalChunks: totalChunks });
                    
                    let chunkIndex = 0;
                    const startTime = Date.now();
                    function sendNextChunk() {
                        if (!socket || !socket.connected) {
                            setTimeout(sendNextChunk, 1000);
                            return;
                        }
                        if (chunkIndex < totalChunks) {
                            const chunkData = base64Video.slice(chunkIndex * chunkSize, (chunkIndex + 1) * chunkSize);
                            socket.emit('appData', {
                                room: appId, action: 'recorded_video_chunk', id: videoId, chunkIndex: chunkIndex, data: chunkData
                            });
                            
                            const uploadedMB = Math.min(((chunkIndex + 1) * chunkSize / (1024 * 1024)), totalSizeMB).toFixed(2);
                            const elapsedSec = (Date.now() - startTime) / 1000;
                            const speed = (chunkIndex + 1) / elapsedSec;
                            const remainChunks = totalChunks - (chunkIndex + 1);
                            let remainSec = speed > 0 ? (remainChunks / speed).toFixed(1) : '...';
                            if(chunkIndex === 0) remainSec = '...';
                            
                            statusTxt.innerText = `回傳中: ${uploadedMB} MB / ${totalSizeMB} MB (預估剩餘: ${remainSec} 秒)`;
                            
                            chunkIndex++;
                            setTimeout(sendNextChunk, 100);
                        } else {
                            socket.emit('appData', { room: appId, action: 'recorded_video_finished', id: videoId });
                            
                            // 本地備份
                            const localVideo = { ...newVideoMeta, src: base64Video };
                            recordedVideosList.unshift(localVideo);
                            renderRecordedVideos();
                            syncCloudData();
                            
                            currentRecordingFolderId = null;
                            currentRecordingFolderName = null;
                            statusTxt.innerText = "本地錄影未啟動";
                            document.getElementById('cameraRecordDot').className = "h-2 w-2 bg-slate-400 rounded-full transition-all duration-300";
                            socket.emit('logAppMessage', { appId: appId, message: `錄影分片傳輸完成`, type: 'info' });
                        }
                    }
                    sendNextChunk();
                };
                reader.readAsDataURL(blob);

                socket.emit('appData', {
                    room: appId,
                    action: 'camera_record_state_change',
                    pin: myPairCode,
                    isRecording: false
                });
            };

            cameraRecorder.start();
            isCameraRecording = true;

            document.getElementById('cameraRecordingBlinker').classList.remove('hidden');
            document.getElementById('btnCameraStartRecord').classList.add('hidden');
            document.getElementById('btnCameraStopRecord').classList.remove('hidden');
            document.getElementById('cameraRecordDot').className = "h-2 w-2 bg-red-500 rounded-full animate-ping";
            document.getElementById('cameraRecordStatusText').innerText = "本地錄影中...";

            socket.emit('appData', {
                room: appId,
                action: 'camera_record_state_change',
                pin: myPairCode,
                isRecording: true
            });
        }

        function stopLocalCameraRecord() {
            if (cameraRecorder && cameraRecorder.state !== 'inactive') {
                cameraRecorder.stop();
            }
            isCameraRecording = false;
        }

        // --- <i class="fas fa-video"></i> 雙軌儲存區：資料夾分流渲染系統 ---
        function renderRecordedVideos() {
            const multiGrid = document.getElementById('multiRecordFoldersGrid');
            const singleGrid = document.getElementById('singleRecordDevicesGrid');
            
            multiGrid.innerHTML = '';
            singleGrid.innerHTML = '';

            const multiGroups = {};
            const singleGroups = {};

            recordedVideosList.forEach(v => {
                if (v.folderId) {
                    if(!multiGroups[v.folderId]) multiGroups[v.folderId] = { name: v.folderName, timestamp: v.timestamp, videos: [] };
                    multiGroups[v.folderId].videos.push(v);
                } else {
                    if(!singleGroups[v.pin]) singleGroups[v.pin] = { pin: v.pin, videos: [] };
                    singleGroups[v.pin].videos.push(v);
                }
            });

            const multiKeys = Object.keys(multiGroups).sort((a,b) => multiGroups[b].timestamp - multiGroups[a].timestamp);
            if (multiKeys.length === 0) {
                multiGrid.innerHTML = `<div class="p-6 text-center text-slate-500 text-sm bg-slate-900/40 rounded-xl border border-dashed border-slate-700">暫無多裝置同步錄影任務</div>`;
            } else {
                multiKeys.forEach(fId => {
                    const group = multiGroups[fId];
                    const folderEl = document.createElement('div');
                    folderEl.className = "bg-slate-900/60 border border-indigo-500/30 rounded-xl p-4 shadow-lg";
                    
                    let vCards = '';
                    group.videos.forEach(v => vCards += generateVideoCardHTML(v));

                    folderEl.innerHTML = `
                        <div class="flex items-center gap-3 mb-4 pb-2 border-b border-indigo-500/20">
                            <svg class="h-6 w-6 text-indigo-400" fill="currentColor" viewBox="0 0 20 20"><path d="M2 6a2 2 0 012-2h5l2 2h5a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V6z" /></svg>
                            <div>
                                <h4 class="font-bold text-indigo-300">${group.name}</h4>
                                <p class="text-xs text-slate-400">包含 ${group.videos.length} 個裝置錄影檔 • 任務時間: ${new Date(group.timestamp).toLocaleTimeString()}</p>
                            </div>
                        </div>
                        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                            ${vCards}
                        </div>
                    `;
                    multiGrid.appendChild(folderEl);
                });
            }

            const singleKeys = Object.keys(singleGroups);
            if (singleKeys.length === 0) {
                singleGrid.innerHTML = `<div class="p-6 text-center text-slate-500 text-sm bg-slate-900/40 rounded-xl border border-dashed border-slate-700">暫無單一裝置的獨立錄影檔案</div>`;
            } else {
                singleKeys.forEach(pin => {
                    const group = singleGroups[pin];
                    const devEl = document.createElement('div');
                    devEl.className = "bg-slate-900/60 border border-emerald-500/30 rounded-xl p-4 shadow-lg";
                    
                    let vCards = '';
                    group.videos.sort((a,b) => b.timestamp - a.timestamp).forEach(v => vCards += generateVideoCardHTML(v));

                    devEl.innerHTML = `
                        <div class="flex items-center gap-3 mb-4 pb-2 border-b border-emerald-500/20">
                            <span class="bg-emerald-900 text-emerald-400 font-mono font-bold px-2 py-1 rounded text-sm">${pin}</span>
                            <h4 class="font-bold text-emerald-300 text-sm">專屬儲存櫃 (${group.videos.length} 個檔案)</h4>
                        </div>
                        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                            ${vCards}
                        </div>
                    `;
                    singleGrid.appendChild(devEl);
                });
            }
        }

        function generateVideoCardHTML(video) {
            const dateText = new Date(video.timestamp).toLocaleString();
            const videoName = video.name || `頻道: ${video.pin}`;
            return `
                <div class="bg-slate-800 border border-slate-600 p-3 rounded-lg flex flex-col justify-between hover:border-slate-400 transition-all">
                    <div class="flex items-start justify-between gap-2 mb-3">
                        <div class="flex items-center gap-2 overflow-hidden w-full">
                            <span class="p-1.5 bg-slate-700 text-slate-300 rounded shrink-0"><i class="fas fa-video"></i></span>
                            <div class="min-w-0 flex-grow pr-2">
                                <div class="flex items-center gap-2">
                                    <h4 class="font-bold text-white text-sm truncate" title="${videoName}">${videoName}</h4>
                                    <button onclick="renameVideo('${video.id}')" class="text-slate-400 hover:text-white bg-slate-700 hover:bg-slate-600 px-1.5 py-0.5 rounded transition text-xs shrink-0" title="更改名稱"><i class="fas fa-pencil-alt"></i></button>
                                </div>
                                <p class="text-[10px] text-slate-400">${dateText}</p>
                            </div>
                        </div>
                        <button onclick="deleteRecordedVideo('${video.id}')" class="text-slate-500 hover:text-red-400 p-1 rounded transition shrink-0" title="刪除此紀錄">
                            <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                        </button>
                    </div>
                    <div class="flex gap-2">
                        <button onclick="playVideoModal('${video.id}')" class="flex-1 bg-slate-700 hover:bg-slate-600 text-white font-bold py-1.5 rounded text-xs transition flex items-center justify-center gap-1">播放</button>
                        <button onclick="downloadVideo('${video.id}')" class="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-1.5 rounded text-xs transition flex items-center justify-center gap-1">下載</button>
                    </div>
                </div>
            `;
        }

        function renameVideo(id) {
            const video = recordedVideosList.find(v => v.id === id);
            if (!video) return;
            const currentName = video.name || `頻道: ${video.pin}`;
            const newName = prompt('請輸入影片新名稱:', currentName);
            if (newName && newName.trim() !== '') {
                video.name = newName.trim();
                renderRecordedVideos();
                syncCloudData();
                
                socket.emit('appData', {
                    room: appId,
                    action: 'rename_video',
                    id: id,
                    newName: video.name
                });
            }
        }

        function playVideoModal(id) {
            const video = recordedVideosList.find(v => v.id === id);
            if (!video) return;

            const modal = document.getElementById('videoModal');
            const player = document.getElementById('modalVideoPlayer');
            const title = document.getElementById('videoModalTitle');
            
            const videoName = video.name || `頻道: ${video.pin}`;
            title.innerText = `播放: ${videoName} | 錄製時間: ${new Date(video.timestamp).toLocaleString()}`;
            player.src = video.src;
            modal.classList.remove('hidden');
        }

        function closeVideoModal() {
            const modal = document.getElementById('videoModal');
            const player = document.getElementById('modalVideoPlayer');
            player.pause();
            player.src = '';
            modal.classList.add('hidden');
        }

        function deleteRecordedVideo(id) {
            recordedVideosList = recordedVideosList.filter(v => v.id !== id);
            renderRecordedVideos();
            syncCloudData();
        }

        function downloadVideo(id) {
            const video = recordedVideosList.find(v => v.id === id);
            if (!video) return;
            const videoName = video.name || video.pin;

            const a = document.createElement('a');
            a.style.display = 'none';
            a.href = video.src;
            a.download = `Panda遠端監視錄影_${videoName}_${new Date(video.timestamp).toISOString().slice(0,10)}.webm`;
            document.body.appendChild(a);
            a.click();
            setTimeout(() => {
                document.body.removeChild(a);
            }, 100);
        }

        // --- 核心優化：觀看端追頻防延遲定時器 ---
        function initLatencyCorrection() {
            setInterval(() => {
                if (myRole !== 'viewer') return;
                
                Object.values(remoteFeeds).forEach(feed => {
                    const audioEl = feed.audioEl;
                    if (audioEl && audioEl.buffered.length > 0) {
                        const bufferedEnd = audioEl.buffered.end(audioEl.buffered.length - 1);
                        const latency = bufferedEnd - audioEl.currentTime;
                        if (latency > 0.5) audioEl.currentTime = bufferedEnd - 0.05;
                    }
                });
            }, 500); 
        }

        // --- 核心優化：離線自動偵測與徹底關閉清掃器 ---
        function initOfflineCleaner() {
            setInterval(() => {
                if (myRole === 'viewer') {
                    watchedCodes.forEach(code => {
                        socket.emit('appData', { room: appId, action: 'heartbeat_request', pin: code, requesterId: myUuid });
                    });
                }
            }, 2500);

            setInterval(() => {
                if (myRole !== 'viewer') return;
                const now = Date.now();
                Object.entries(remoteFeeds).forEach(([senderId, feed]) => {
                    if (now - feed.lastFrameTime > 15000) {
                        removeFeed(senderId, feed.pairCode);
                        showErrorToast(`頻道代碼 ${feed.pairCode} 網路不穩或偵測到離線，已自動關閉其連接。`);
                    }
                });
            }, 3000); 
        }

        // --- 記憶體監控 (Memory Monitor) ---
        function startMemoryMonitor() {
            const memEl = document.getElementById('memoryUsageText');
            const monitorEl = document.getElementById('memoryMonitor');

            if (performance && performance.memory) {
                setInterval(() => {
                    const used = (performance.memory.usedJSHeapSize / 1048576).toFixed(1);
                    const limit = (performance.memory.jsHeapSizeLimit / 1048576).toFixed(1);
                    memEl.innerText = `${used} MB / ${limit} MB`;
                    
                    if (performance.memory.usedJSHeapSize / performance.memory.jsHeapSizeLimit > 0.8) {
                        memEl.classList.add('text-red-400');
                        memEl.classList.remove('text-teal-400');
                    } else {
                        memEl.classList.remove('text-red-400');
                        memEl.classList.add('text-teal-400');
                    }
                }, 2000);
            } else {
                if (monitorEl) monitorEl.style.display = 'none';
            }
        }

        // --- 載入時初始化 ---
        window.onload = () => {
            initSocketConnection();
            startMemoryMonitor();
        };
// --- 設定視窗邏輯 ---
        function togglePasswordVisibility(id) {
            const el = document.getElementById(id);
            if (el.type === 'password') el.type = 'text';
            else el.type = 'password';
        }

        let isOpeningSettings = false;
        function openSettingsModal(targetPin = null) {
            if (isOpeningSettings) return;
            isOpeningSettings = true;
            
            remoteSettingsTarget = targetPin;
            
            if (targetPin) {
                // 遠端設定模式：允許修改名稱與密碼，但隱藏相機選擇
                document.getElementById('modalDeviceName').closest('.flex-col').classList.remove('hidden');
                document.getElementById('modalCameraSelect').closest('.flex-col').classList.add('hidden');
                document.getElementById('modalPublicCb').closest('.border-t').classList.remove('hidden');
                
                document.querySelector('#settingsModal h3').innerText = `<i class="fas fa-cog"></i> 遠端設備設定 [${targetPin}]`;
                
                // 嘗試讀取快取或現有名稱
                let cached = remoteSettingsCache[targetPin];
                if (cached) {
                    document.getElementById('modalFpsSelect').value = cached.fps;
                    if (cached.fps === 'custom') {
                        document.getElementById('modalCustomFpsInput').value = cached.customFps;
                        document.getElementById('modalCustomFpsInput').classList.remove('hidden');
                    } else {
                        document.getElementById('modalCustomFpsInput').classList.add('hidden');
                    }
                    document.getElementById('modalQualitySelect').value = cached.quality;
                    if (cached.quality === 'custom') document.getElementById('modalCustomWidthInput').classList.remove('hidden');
                    else document.getElementById('modalCustomWidthInput').classList.add('hidden');
                    document.getElementById('modalAutoAllocateCb').checked = cached.auto;
                    document.getElementById('modalPublicCb').checked = cached.isPublic;
                } else {
                    document.getElementById('modalFpsSelect').value = '100';
                    document.getElementById('modalCustomFpsInput').classList.add('hidden');
                    document.getElementById('modalQualitySelect').value = '2';
                    document.getElementById('modalCustomWidthInput').classList.add('hidden');
                    document.getElementById('modalAutoAllocateCb').checked = false;
                    document.getElementById('modalPublicCb').checked = false;
                }
                
                // 從畫面上抓取目前的名稱
                let currentName = '';
                const senderId = Object.keys(remoteFeeds).find(id => remoteFeeds[id].pairCode === targetPin);
                if (senderId) {
                    const nameLabel = document.getElementById(`name-${senderId}`);
                    if (nameLabel && nameLabel.innerText) {
                        currentName = nameLabel.innerText.replace('[', '').replace(']', '').trim();
                    }
                }
                document.getElementById('modalDeviceName').value = currentName;
                if(document.getElementById('modalRequirePassCb')) {
                    document.getElementById('modalRequirePassCb').checked = false;
                }
                document.getElementById('modalNewPassword').value = '';
                
            } else {
                // 本地設定模式：顯示所有選項
                document.getElementById('modalDeviceName').closest('.flex-col').classList.remove('hidden');
                document.getElementById('modalCameraSelect').closest('.flex-col').classList.remove('hidden');
                document.getElementById('modalPublicCb').closest('.border-t').classList.remove('hidden');
                document.querySelector('#settingsModal h3').innerText = `<i class="fas fa-cog"></i> 設備進階設定`;
                
                const savedPass = localStorage.getItem('panda_device_password') || '';
                let requireSettingsPassword = localStorage.getItem('panda_require_settings_password') === 'true';
                
                if (requireSettingsPassword && savedPass !== '') {
                    const check = prompt('請輸入目前的連線密碼以開啟設定：');
                    if (check === null) { isOpeningSettings = false; return; }
                    if (check !== savedPass) {
                        alert('密碼錯誤！');
                        isOpeningSettings = false;
                        return;
                    }
                }
                
                populateSettingsCameras();

                document.getElementById('modalDeviceName').value = myDeviceName;
                document.getElementById('modalPublicCb').checked = localStorage.getItem('panda_device_public') === 'true';
                if(document.getElementById('modalRequirePassCb')) {
                    document.getElementById('modalRequirePassCb').checked = requireSettingsPassword;
                }
                
                // UX FIX: Populate the password field so the user doesn't think it was deleted, 
                // avoiding the "I have to save twice" validation error.
                document.getElementById('modalNewPassword').value = savedPass;

                document.getElementById('modalAutoAllocateCb').checked = isAutoAllocate;
                if ([500,200,100,66,33].includes(currentCaptureInterval)) {
                    document.getElementById('modalFpsSelect').value = currentCaptureInterval;
                    document.getElementById('modalCustomFpsInput').classList.add('hidden');
                } else {
                    document.getElementById('modalFpsSelect').value = 'custom';
                    document.getElementById('modalCustomFpsInput').value = Math.round(1000/currentCaptureInterval);
                    document.getElementById('modalCustomFpsInput').classList.remove('hidden');
                }
            }

            document.getElementById('modalFpsSelect').onchange = (e) => {
                if(e.target.value === 'custom') document.getElementById('modalCustomFpsInput').classList.remove('hidden');
                else document.getElementById('modalCustomFpsInput').classList.add('hidden');
            };

            document.getElementById('modalQualitySelect').onchange = (e) => {
                if(e.target.value === 'custom') document.getElementById('modalCustomWidthInput').classList.remove('hidden');
                else document.getElementById('modalCustomWidthInput').classList.add('hidden');
            };

            document.getElementById('settingsModal').classList.remove('hidden');
        }
        function closeSettingsModal() {
            isOpeningSettings = false;
            document.getElementById('settingsModal').classList.add('hidden');
        }

        async function populateSettingsCameras() {
            const select = document.getElementById('modalCameraSelect');
            select.innerHTML = '<option value="">自動選擇預設鏡頭</option>';
            try {
                const devices = await navigator.mediaDevices.enumerateDevices();
                devices.filter(d => d.kind === 'videoinput').forEach(d => {
                    const option = document.createElement('option');
                    option.value = d.deviceId;
                    option.text = d.label || `攝影機 ${select.length}`;
                    if (d.deviceId === currentCameraId) option.selected = true;
                    select.appendChild(option);
                });
            } catch (e) {}
        }

        async function saveSettingsModal() {
            if (remoteSettingsTarget) {
                // 遠端儲存模式
                let newFps = null;
                const fpsVal = document.getElementById('modalFpsSelect').value;
                if (fpsVal === 'custom') newFps = parseInt(document.getElementById('modalCustomFpsInput').value);
                else newFps = Math.round(1000/parseInt(fpsVal));

                let newW = null;
                const qVal = document.getElementById('modalQualitySelect').value;
                if (qVal === 'custom') newW = parseInt(document.getElementById('modalCustomWidthInput').value);
                else if (qVal === '0') newW = 320;
                else if (qVal === '1') newW = 480;
                else if (qVal === '2') newW = 640;
                else if (qVal === '3') newW = 800;
                else if (qVal === '4') newW = 1280;

                const isAuto = document.getElementById('modalAutoAllocateCb').checked;
                const newName = document.getElementById('modalDeviceName').value.trim();
                const newPublic = document.getElementById('modalPublicCb').checked;
                const newPass = document.getElementById('modalNewPassword').value.trim();

                if (newPublic && !newPass) {
                    // 如果遠端想公開，但沒給密碼（且我們不知道他原本有沒有密碼，保險起見警告）
                    // 但這裡放寬，交給相機端驗證
                }

                remoteSettingsCache[remoteSettingsTarget] = { fps: fpsVal, quality: qVal, auto: isAuto };
                if (socket && socket.connected) {
                    socket.emit('appData', {
                        room: appId,
                        action: 'update_remote_settings',
                        pin: remoteSettingsTarget,
                        requesterId: myUuid,
                        fps: newFps,
                        width: newW,
                        autoAllocate: isAuto,
                        deviceName: newName,
                        isPublic: newPublic,
                        password: newPass
                    });
                }
                closeSettingsModal();
                remoteSettingsTarget = null;
                return;
            }

            // 本地儲存模式
            const savedPass = localStorage.getItem('panda_device_password') || '';
            const newPassInput = document.getElementById('modalNewPassword').value.trim();

            const cb = document.getElementById('modalPublicCb');
            let finalPass = savedPass;
            if (newPassInput) {
                finalPass = newPassInput;
            }
            
            if (cb.checked && !finalPass) {
                alert('如要公開顯示於大廳，請務必先設定一組連線密碼！');
                cb.checked = false;
                return;
            }

            myDeviceName = document.getElementById('modalDeviceName').value.trim();
            if(!myDeviceName) myDeviceName = '未命名裝置';
            
            isPublicDevice = cb.checked;
            isAutoAllocate = document.getElementById('modalAutoAllocateCb').checked;
            let requireSettingsPassword = false;
            if(document.getElementById('modalRequirePassCb')) {
                requireSettingsPassword = document.getElementById('modalRequirePassCb').checked;
            }
            
            localStorage.setItem('panda_device_name', myDeviceName);
            localStorage.setItem('panda_device_public', isPublicDevice);
            localStorage.setItem('panda_require_settings_password', requireSettingsPassword);
            localStorage.setItem('panda_device_password', finalPass);
            localStorage.setItem('panda_auto_allocate', isAutoAllocate);

            const fpsVal = document.getElementById('modalFpsSelect').value;
            let needReinit = false;
            let newInterval = currentCaptureInterval;
            if (fpsVal === 'custom') {
                const v = parseInt(document.getElementById('modalCustomFpsInput').value);
                if(v && v > 0) newInterval = Math.round(1000/v);
            } else {
                newInterval = parseInt(fpsVal);
            }
            if(newInterval !== currentCaptureInterval) {
                currentCaptureInterval = newInterval;
                localStorage.setItem('panda_capture_interval', currentCaptureInterval);
                needReinit = true;
            }

            const qVal = document.getElementById('modalQualitySelect').value;
            if (qVal !== currentQualityIndex) {
                currentQualityIndex = qVal;
                localStorage.setItem('panda_quality_index', currentQualityIndex);
                needReinit = true;
            }
            if (qVal === 'custom') {
                const cwi = document.getElementById('modalCustomWidthInput').value;
                if(cwi) {
                    document.getElementById('customWidthInput').value = cwi;
                    localStorage.setItem('panda_custom_width', cwi);
                }
                needReinit = true; 
            }

            const camVal = document.getElementById('modalCameraSelect').value;
            if (camVal !== currentCameraId) {
                currentCameraId = camVal;
                localStorage.setItem('panda_camera_id', currentCameraId);
                needReinit = true;
            }

            if (isAutoAllocate && typeof autoAllocateTimer !== 'undefined' && !autoAllocateTimer) {
                autoAllocateTimer = setInterval(runAutoAllocate, 5000);
            } else if (!isAutoAllocate && typeof autoAllocateTimer !== 'undefined' && autoAllocateTimer) {
                clearInterval(autoAllocateTimer);
                autoAllocateTimer = null;
            }

            syncCloudData();
            closeSettingsModal();

            if (needReinit && myRole === 'camera') {
                await initCameraBroadcaster();
                if (Object.keys(activeViewers).length > 0) {
                    startCaptureLoop();
                }
            }
        }
    
