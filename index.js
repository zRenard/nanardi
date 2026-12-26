// Initialize DataTable
let table;

// Index des colonnes du tableau
const COL = { note: 0, annee: 2, date: 3, award: 7 };

// DataTables retire du DOM les lignes filtrées et les cellules des colonnes masquées :
// passer par son API, et non par $('tbody tr') ou $row.find('td[...]'), pour toutes les atteindre.
function getAllRows() {
    return table.rows().nodes().toArray();
}

function getTitle(row) {
    return $(row).find('td[title], td[titre]').first().text().trim();
}

function getCell(row, column) {
    return $(table.cell(row, column).node());
}

// Variables globales pour la navigation des images
let currentMovieImages = [];
let currentImageIndex = 0;
let currentMovieTitle = '';

// Suppress console errors for failed resource loads globally
globalThis.addEventListener('error', function(event) {
    // Suppress errors for images that fail to load
    if (event.filename && event.filename.includes('media/')) {
        return true;
    }
}, true);

$(document).ready(function() {
    console.log('DOM ready, initializing DataTable...');
    // Custom ordering: use the numeric value from the cell's `data-order` attribute
    // This plugin returns an array of numeric values used by DataTables when ordering the column.
    $.fn.dataTable.ext.order['dom-data-order'] = function (settings, col) {
        return this.api().column(col, { order: 'index' }).nodes().map(function (td) {
            const v = $(td).attr('data-order');
            return v !== undefined && v !== null ? Number.parseFloat(v) || 0 : 0;
        });
    };

    // Custom ordering for dates: read `data-sort-value` (US format YYYY-MM-DD) for sorting
    // but display dates in French format via render function
    $.fn.dataTable.ext.order['dom-date-us'] = function (settings, col) {
        return this.api().column(col, { order: 'index' }).nodes().map(function (td) {
            const v = $(td).attr('data-sort-value');
            if (!v) return 0;
            // Convert YYYY-MM-DD to a sortable numeric value: YYYYMMDD
            const parts = v.split('-');
            if (parts.length === 3) {
                return Number.parseInt(parts[0] + parts[1] + parts[2], 10);
            }
            return 0;
        });
    };

    // Custom ordering for awards: read `type` attribute and sort by specific order
    // Order: or-2025, cringe-2025, kong-2025, jaquette-2025, nanarvet-2025
    $.fn.dataTable.ext.order['dom-award-type'] = function (settings, col) {
        const awardOrder = {
            'or-2025': 1,
            'cringe-2025': 2,
            'kong-2025': 3,
            'jaquette-2025': 4,
            'nanarvet-2025': 5
        };
        return this.api().column(col, { order: 'index' }).nodes().map(function (td) {
            const typeAttr = $(td).attr('type');
            if (typeAttr && awardOrder[typeAttr]) {
                return awardOrder[typeAttr];
            }
            // Empty cells or unknown types go to the end
            return 999;
        });
    };
    
    table = new DataTable('#liste', {
        paging: false,
        search: {
            caseInsensitive: true,
            regex: false,
            smart: true,
            return: false
        },
        searchDelay: 0,
        order: [[3, 'desc']],
        language: {
            info: '_TOTAL_ films',
            infoEmpty: 'Aucun films disponible',
            infoFiltered: '(filtré de _MAX_ films au total)',
            lengthMenu: 'Afficher _MENU_ films par page',
            zeroRecords: 'Aucun films trouvé - désolé',
            search: 'Recherche:'
        },
        lengthMenu: [
            [20, 40, 60, -1],
            [20, 40, 60, 'All']
        ],
        columnDefs: [
            { targets: 8, visible: false },
            {
                targets: 3,
                // Use custom date ordering that reads `data-sort-value` (US format)
                orderDataType: 'dom-date-us'
            },
            {
                targets: 7,
                // Use custom award ordering that reads `type` attribute
                orderDataType: 'dom-award-type'
            },
            {
                targets: 0,
                // Use our custom order plugin that reads `data-order`
                orderDataType: 'dom-data-order',
                type: 'num',
                render: function (data, type, row, meta) {
                    // For ordering, return the numeric rating value.
                    if (type === 'sort' || type === 'order') {
                        try {
                            // Try data-order attribute first
                            const settings = meta.settings;
                            const $table = $(settings.nTable);
                            const $cell = $table.find('tbody tr').eq(meta.row).find('td').eq(meta.col);
                            const orderAttr = $cell.attr('data-order');
                            if (orderAttr !== undefined) {
                                const n = Number.parseFloat(orderAttr);
                                return Number.isNaN(n) ? 0 : n;
                            }

                            // Fallback: extract from hidden .rating-sort span in the HTML
                            if (typeof data === 'string') {
                                const m = data.match(/<span[^>]*class=["']rating-sort["'][^>]*>(\d+)\/<\/span>|<span[^>]*class=["']rating-sort["'][^>]*>(\d+)<\/span>/i);
                                if (m) {
                                    const val = m[1] || m[2];
                                    const n2 = Number.parseFloat(val);
                                    return Number.isNaN(n2) ? 0 : n2;
                                }
                            }

                            return 0;
                        } catch (err) {
                            return 0;
                        }
                    }

                    // For filtering, return only semantic text (avoid matching HTML class names like "star").
                    if (type === 'filter') {
                        try {
                            if (typeof data === 'string') {
                                const $tmp = $('<div>').html(data);
                                const score = ($tmp.find('.rating-sort').text() || '').replace('/', '').trim();
                                return score ? `${score}/10` : '';
                            }
                            return '';
                        } catch (err) {
                            return '';
                        }
                    }

                    // For display and other types, return original data
                    return data;
                }
            }
        ],
    });

    // Place "info" on the same top row as search (Bootstrap layout compatibility).
    const moveInfoToTopRow = () => {
        const $dtContainer = $(table.table().container());
        const $dtRows = $dtContainer.find('> .row');
        const $topRow = $dtRows.eq(0);
        const $bottomRow = $dtRows.eq(2);
        const $topStart = $topRow.find('.dt-layout-start');
        const $info = $dtContainer.find('.dt-info').first();

        if ($topStart.length && $info.length) {
            $topStart.empty().append($info);
            if ($bottomRow.length && $bottomRow.find('.dt-info').length === 0 && !$bottomRow.text().trim()) {
                $bottomRow.remove();
            }
        }
    };

    // Try immediately, then watch the container for the async DOM insertion instead of polling.
    const $dtContainer = $(table.table().container());
    const dtContainerEl = $dtContainer.get(0);

    const tryMoveAndDisconnect = (observer) => {
        moveInfoToTopRow();
        const hasMoved = $dtContainer.find('> .row').eq(0).find('.dt-info').length > 0;
        if (hasMoved && observer) {
            observer.disconnect();
        }
        return hasMoved;
    };

    if (dtContainerEl && !tryMoveAndDisconnect()) {
        const infoObserver = new MutationObserver(() => tryMoveAndDisconnect(infoObserver));
        infoObserver.observe(dtContainerEl, { childList: true, subtree: true });
        // Safety cutoff in case the info element never appears.
        setTimeout(() => infoObserver.disconnect(), 2000);
    }

    table.on('draw.nanardiInfoPlacement', moveInfoToTopRow);

    // Retire le filtre du lien direct ; défini plus bas, avec les autres filtres.
    let clearFilmFilter = () => {};

    // Force instant filtering on each typed character.
    $(document)
        .off('input.nanardiInstantSearch', 'div.dt-search input, div.dataTables_filter input')
        .on('input.nanardiInstantSearch', 'div.dt-search input, div.dataTables_filter input', function () {
            clearFilmFilter();
            table.search(this.value, {
                caseInsensitive: true,
                regex: false,
                smart: true
            }).draw();
        });
    
    movieRating = new MovieRating();
        
    // Apply award styling based on cell content
    $('td[award]').each(function() {
        const $cell = $(this);
        const typeAttr = $cell.attr('type');
        
        // Award configurations with icons and labels
        const awardConfig = {
            'or-2025': { icon: '⭐', label: 'Ninja d\'Or 2025', class: 'award-or' },
            'cringe-2025': { icon: '😬', label: 'Le cringe était presque parfait 2025', class: 'award-cringe-badge' },
            'kong-2025': { icon: '🦧', label: 'Un petit trucs en plus 2025', class: 'award-kong-badge' },
            'jaquette-2025': { icon: '🎬', label: 'CarJaquette 2025', class: 'award-jaquette-badge' },
            'nanarvet-2025': { icon: '💀', label: 'Nanarvet 2025', class: 'award-nanarvet-badge' }
        };
        
        // Check for type attribute and create badge structure
        if (typeAttr && awardConfig[typeAttr]) {
            const config = awardConfig[typeAttr];
            const badge = $('<span>').addClass('award-badge-cell ' + config.class)
                .append(
                    $('<span>').addClass('badge-icon').text(config.icon),
                    $('<span>').addClass('badge-label').text(config.label)
                );
            $cell.empty().append(badge);
        }
    });
    
    // Count and display awards 2025 by type
    const orCount = $('td[award][type="or-2025"]').length;
    const cringeCount = $('td[award][type="cringe-2025"]').length;
    const kongCount = $('td[award][type="kong-2025"]').length;
    const jaquetteCount = $('td[award][type="jaquette-2025"]').length;
    const nanarvetCount = $('td[award][type="nanarvet-2025"]').length;
    const nominated2025Count = $('td[award][type$="-2025"]').length;
    
    $('#orCount').text(orCount);
    $('#cringeCount').text(cringeCount);
    $('#kongCount').text(kongCount);
    $('#jaquetteCount').text(jaquetteCount);
    $('#nanarvetCount').text(nanarvetCount);
    $('#nominated2025Count').text(nominated2025Count);

    const unawarded2026Count = $('td[award]').filter(function() {
        return !$(this).attr('type');
    }).length;
    $('#unawarded2026Count').text(unawarded2026Count);
    
    // Award filter functionality
    let currentAwardFilter = null;
    
    // Custom search function for award filtering
    $.fn.dataTable.ext.search.push(
        function(settings, data, dataIndex) {
            // If no filter is active, show all rows
            if (!currentAwardFilter) {
                return true;
            }
            
            // Get the award cell (column 7)
            const awardType = getCell(dataIndex, COL.award).attr('type');
            
            if (currentAwardFilter === 'unawarded-2026') {
                return !awardType;
            }

            if (currentAwardFilter === 'nominated-2025') {
                return Boolean(awardType && awardType.endsWith('-2025'));
            }

            return awardType === currentAwardFilter;
        }
    );
    
    // Lien direct vers un film : ?film=<identifiant IMDb> n'affiche que ce film
    let currentFilmId = new URL(window.location.href).searchParams.get('film');
    $.fn.dataTable.ext.search.push((settings, data, dataIndex) =>
        !currentFilmId || table.row(dataIndex).node().dataset.imdbId === currentFilmId);

    const setFilmInUrl = (imdbId) => {
        const url = new URL(window.location.href);
        if (imdbId) url.searchParams.set('film', imdbId);
        else url.searchParams.delete('film');
        window.history.replaceState(null, '', url);
    };

    const showFilm = (row) => {
        currentFilmId = row.dataset.imdbId;
        $('#filmFilterTitle').text(getTitle(row));
        $('#filmFilter').prop('hidden', false);
        setFilmInUrl(currentFilmId);
    };

    clearFilmFilter = () => {
        if (!currentFilmId) return;
        currentFilmId = null;
        $('#filmFilter').prop('hidden', true);
        setFilmInUrl(null);
    };

    $('#filmFilterClear').on('click', () => {
        clearFilmFilter();
        table.draw();
    });

    const linkedRow = getAllRows().find((row) => row.dataset.imdbId === currentFilmId);
    if (linkedRow) {
        showFilm(linkedRow);
        document.getElementById('filmFilter').scrollIntoView();
    } else {
        // Identifiant inconnu : afficher toute la liste
        currentFilmId = null;
    }

    // Nanar au hasard, parmi les films que laissent passer la recherche et le filtre d'award
    $('#randomFilm').on('click', () => {
        const previousId = currentFilmId;
        clearFilmFilter();
        table.draw();

        const unratedOnly = $('#randomUnrated').prop('checked');
        const candidates = table.rows({ search: 'applied' }).nodes().toArray().filter((row) =>
            !unratedOnly || movieRating.getRating(getTitle(row), row.dataset.imdbId) === 0);
        if (!candidates.length) {
            movieRating.showInfoDialog('Aucun film ne correspond aux filtres actifs.', 'Nanar au hasard');
            return;
        }

        // Ne pas retomber sur le film déjà affiché, sauf s'il est le seul
        const others = candidates.filter((row) => row.dataset.imdbId !== previousId);
        const pool = others.length ? others : candidates;
        showFilm(pool[Math.floor(Math.random() * pool.length)]);
        table.draw();
        document.querySelector('.controls-section').scrollIntoView();
    });

    // Copie du lien direct vers un film
    $('#liste tbody').on('click', '.copy-link', async function () {
        const url = new URL(window.location.pathname, window.location.origin);
        url.searchParams.set('film', this.closest('tr').dataset.imdbId);
        try {
            await navigator.clipboard.writeText(url.href);
        } catch (error) {
            // Presse-papiers refusé ou indisponible : donner le lien à copier à la main
            movieRating.showInfoDialog(url.href, 'Lien vers le film');
            return;
        }
        const $button = $(this).text('✅').attr('aria-label', 'Lien copié');
        setTimeout(() => $button.text('🔗').attr('aria-label', 'Copier le lien vers ce film'), 1500);
    });

    // Add click handlers to award badges
    $('.award-badge[data-award-type]').on('click', function() {
        clearFilmFilter();
        const awardType = $(this).attr('data-award-type');
        
        // Toggle filter: if clicking the same badge, remove filter
        if (currentAwardFilter === awardType) {
            currentAwardFilter = null;
            $('.award-badge')
                .removeClass('active')
                .attr('aria-pressed', 'false');
        } else {
            currentAwardFilter = awardType;
            $('.award-badge')
                .removeClass('active')
                .attr('aria-pressed', 'false');
            $(this).addClass('active');
            $(this).attr('aria-pressed', 'true');
        }
        
        // Redraw table with filter
        table.draw();
    });

    $('.award-badge[role="button"]').on('keydown', function(event) {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            $(this).trigger('click');
        }
    });
    
    // Populate date cells AFTER DataTables initialization
    // This converts US dates (YYYY-MM-DD) to French format (DD/MM/YYYY) and stores sort value
    $('tbody tr').each(function() {
        const $row = $(this);
        const dateCell = $row.find('td[date]');
        
        if (dateCell.length) {
            let dateValue = dateCell.text().trim();
            
            // Check if it looks like a full date (YYYY-MM-DD format)
            if (dateValue && dateValue.match(/^\d{4}-\d{2}-\d{2}/)) {
                // Store the US format in data-sort-value for sorting
                dateCell.attr('data-sort-value', dateValue.substring(0, 10)); // Extract just YYYY-MM-DD
                // Convert YYYY-MM-DD to DD/MM/YYYY and display
                const dateMatch = dateValue.match(/(\d{4})-(\d{2})-(\d{2})/);
                if (dateMatch) {
                    const [, year, month, day] = dateMatch;
                    dateCell.text(day + '/' + month + '/' + year);
                }
            }
        }
    });
    
    // Force DataTables to re-read the updated DOM
    try {
        table.rows().invalidate().draw(false);
    } catch (err) {
        // ignore if not ready
    }
});

// Toggle column visibility
$('a.toggle-vis').on('click', function (event) {
    event.preventDefault();
    let column = table.column($(this).attr('data-column'));
    column.visible(!column.visible());
    $(this).toggleClass('icon-visible icon-hidden');
});

// Extract IMDb IDs and process links from the new structure
$('tbody tr').each(function() {
    const $row = $(this);
    const linksCell = $row.find('td[links]');
    
    if (linksCell.length) {
        // Extract URLs from data attributes
        const replayUrl = linksCell.attr('data-replay') || '';
        const imdbUrl = linksCell.attr('data-imdb') || '';
        const justwatchUrl = linksCell.attr('data-justwatch') || '';
        
        // Keep the IMDb ID on the row itself: it stays reachable when columns are hidden
        if (imdbUrl) {
            const imdbIdMatch = imdbUrl.match(/\/title\/(tt\d+)/);
            if (imdbIdMatch) {
                this.dataset.imdbId = imdbIdMatch[1];
            }
        }
        
        // Create merged links cell content
        const linksContainer = $('<div>').addClass('links-container');
        
        // Add YouTube icon if replay URL exists
        if (replayUrl) {
            const youtubeIcon = $('<a>')
                .attr('href', replayUrl)
                .attr('target', '_blank')
                .addClass('youtube-replay-icon')
                .attr('title', 'Regarder sur YouTube')
                .html('<div class="youtube-icon">' +
                      '<svg width="34" height="25" viewBox="0 0 28 20" fill="currentColor">' +
                      '<path d="M27.9727 3.12324C27.6435 1.89323 26.6768 0.926623 25.4468 0.597366C23.2197 2.24288e-07 14.285 0 14.285 0C14.285 0 5.35042 2.24288e-07 3.12323 0.597366C1.89323 0.926623 0.926623 1.89323 0.597366 3.12324C2.24288e-07 5.35042 0 10 0 10C0 10 2.24288e-07 14.6496 0.597366 16.8768C0.926623 18.1068 1.89323 19.0734 3.12323 19.4026C5.35042 20 14.285 20 14.285 20C14.285 20 23.2197 20 25.4468 19.4026C26.6768 19.0734 27.6435 18.1068 27.9727 16.8768C28.5701 14.6496 28.5701 10 28.5701 10C28.5701 10 28.5701 5.35042 27.9727 3.12324Z" fill="#FF0000"/>' +
                      '<path d="M11.4253 14.2854L18.8477 10.0004L11.4253 5.71533V14.2854Z" fill="white"/>' +
                      '</svg></div>');
            linksContainer.append(youtubeIcon);
        }
        
        // Add IMDb icon if IMDb URL exists
        if (imdbUrl) {
            const imdbIcon = $('<a>')
                .attr('href', imdbUrl)
                .attr('target', '_blank')
                .addClass('imdb-replay-icon')
                .attr('title', 'Voir sur IMDb')
                .html('<div class="imdb-icon">' +
                      '<svg width="50" height="25" viewBox="0 0 64 32" fill="currentColor">' +
                      '<rect width="64" height="32" rx="4" fill="#F5C518"/>' +
                      '<text x="32" y="22" font-family="Arial Black, sans-serif" font-size="14" font-weight="900" text-anchor="middle" fill="#000000">IMDb</text>' +
                      '</svg></div>');
            linksContainer.append(imdbIcon);
        }
        
        // Add JustWatch icon if JustWatch URL exists
        if (justwatchUrl) {
            const justwatchIcon = $('<a>')
                .attr('href', justwatchUrl)
                .attr('target', '_blank')
                .addClass('justwatch-replay-icon')
                .attr('title', 'Voir sur JustWatch')
                .html('<div class="justwatch-icon">' +
                      '<svg width="83" height="25" viewBox="0 0 80 24" fill="currentColor">' +
                      '<rect width="80" height="24" rx="12" fill="#FFD23F"/>' +
                      '<text x="40" y="16" font-family="Arial, sans-serif" font-size="10" font-weight="bold" text-anchor="middle" fill="#1A1A1A">JustWatch</text>' +
                      '</svg></div>');
            linksContainer.append(justwatchIcon);
        }
        
        if (this.dataset.imdbId) {
            linksContainer.append($('<button>')
                .attr({ type: 'button', title: 'Copier le lien vers ce film', 'aria-label': 'Copier le lien vers ce film' })
                .addClass('copy-link')
                .text('🔗'));
        }
        
        linksCell.html(linksContainer);
    }
});

function formatImageDisplayName(filename) {
    if (!filename || typeof filename !== 'string') {
        return 'Image';
    }

    // Remove extension, normalize separators, then uppercase first character.
    const withoutExtension = filename.replace(/\.[^/.]+$/, '');
    const normalized = withoutExtension.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!normalized) {
        return 'Image';
    }

    return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

const FALLBACK_IMAGE = './goodenough.jpg';

const mediaUrl = (imdbId, filename) => `media/${imdbId}/${encodeURIComponent(filename)}`;
// Version WebP pour la popin ; les GIF gardent leur original pour rester animés
const largeUrl = (imdbId, filename) => (/\.gif$/i.test(filename)
    ? mediaUrl(imdbId, filename)
    : `large/${imdbId}/${encodeURIComponent(filename)}.webp`);
const thumbUrl = (imdbId, filename) => `thumbs/${imdbId}/${encodeURIComponent(filename)}.webp`;

// Vignette chargée à l'approche de l'écran ; se rabat sur l'original puis sur l'image par défaut.
function createThumbnail(sources, name, className) {
    const remaining = [...sources];
    const $img = $('<img>')
        .attr({ alt: name, title: name, loading: 'lazy', decoding: 'async' })
        .addClass(className);
    $img.on('error', () => {
        if (remaining.length) $img.attr('src', remaining.shift());
    });
    return $img.attr('src', remaining.shift());
}

function showGalleryImage(index) {
    currentImageIndex = index;
    const image = currentMovieImages[index];
    $('#modalPosterImg').attr('src', image.src);
    $('#posterModalLabel').text(`${currentMovieTitle} - ${image.name}`);
    updateNavigationButtons();
}

function openGallery(title, images, index) {
    currentMovieTitle = title;
    currentMovieImages = images;
    showGalleryImage(index);
    $('#posterModal').modal('show');
}

// Se rabat sur l'original si la version WebP manque, puis sur l'image par défaut.
$('#modalPosterImg').on('error', function () {
    const src = this.getAttribute('src');
    const original = currentMovieImages[currentImageIndex]?.original;
    if (original && src !== original && src !== FALLBACK_IMAGE) this.setAttribute('src', original);
    else if (src !== FALLBACK_IMAGE) this.setAttribute('src', FALLBACK_IMAGE);
}).on('load', () => {
    // L'image demandée est affichée : précharger la suivante
    const next = currentMovieImages[currentImageIndex + 1];
    if (next) new Image().src = next.src;
});

// Remplit les cellules Affiche et Images à partir du manifeste généré par scripts/build-media.mjs
async function initializePostersAndImages() {
    // Références prises avant que DataTables ne puisse détacher des lignes ou des cellules
    const films = $('#liste tbody tr').toArray().map((row) => ({
        imdbId: row.dataset.imdbId,
        title: $(row).find('td[title], td[titre]').first().text().trim() || 'Titre inconnu',
        $poster: $(row).find('td[poster]'),
        $images: $(row).find('td[images]')
    }));

    let manifest = {};
    try {
        const response = await fetch('media-manifest.json', { cache: 'no-cache' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        manifest = await response.json();
    } catch (error) {
        console.error('Manifeste des images indisponible (npm run build:media) :', error);
    }

    for (const { imdbId, title, $poster, $images } of films) {
        const { poster = null, images = [] } = manifest[imdbId] || {};
        const galleryItem = (file, name) => ({ src: largeUrl(imdbId, file), original: mediaUrl(imdbId, file), name });
        const gallery = [
            poster ? galleryItem(poster, 'Poster') : { src: FALLBACK_IMAGE, name: 'Poster' },
            ...images.map((file) => galleryItem(file, formatImageDisplayName(file)))
        ];

        const posterSources = poster
            ? [thumbUrl(imdbId, poster), mediaUrl(imdbId, poster), FALLBACK_IMAGE]
            : [FALLBACK_IMAGE];
        $poster.empty().append(
            createThumbnail(posterSources, 'Poster', 'poster-thumbnail-large')
                .on('click', () => openGallery(title, gallery, 0))
        );

        const thumbnails = images.map((file, i) =>
            createThumbnail(
                [thumbUrl(imdbId, file), mediaUrl(imdbId, file)],
                gallery[i + 1].name,
                'additional-image-thumbnail'
            ).on('click', () => openGallery(title, gallery, i + 1)));
        $images.empty().append($('<div>').addClass('images-container').append(thumbnails));
    }
}

// Après l'extraction des identifiants IMDb ci-dessus
initializePostersAndImages();

// Fonction pour mettre à jour la visibilité des boutons de navigation
function updateNavigationButtons() {
    const prevBtn = $('#prevImageBtn');
    const nextBtn = $('#nextImageBtn');
    
    // Afficher le bouton précédent seulement s'il y a une image précédente
    if (currentImageIndex > 0) {
        prevBtn.show();
    } else {
        prevBtn.hide();
    }
    
    // Afficher le bouton suivant seulement s'il y a une image suivante
    if (currentImageIndex < currentMovieImages.length - 1) {
        nextBtn.show();
    } else {
        nextBtn.hide();
    }
}

// Fonction pour afficher l'image précédente
function showPreviousImage() {
    if (currentImageIndex > 0) showGalleryImage(currentImageIndex - 1);
}

// Fonction pour afficher l'image suivante
function showNextImage() {
    if (currentImageIndex < currentMovieImages.length - 1) showGalleryImage(currentImageIndex + 1);
}

// Gestionnaires d'événements pour les boutons de navigation
$('#prevImageBtn').on('click', showPreviousImage);
$('#nextImageBtn').on('click', showNextImage);

// Support pour les touches fléchées du clavier
$(document).on('keydown', function(e) {
    // Vérifier si le modal est ouvert
    if ($('#posterModal').hasClass('show')) {
        if (e.key === 'ArrowLeft') {
            showPreviousImage();
        } else if (e.key === 'ArrowRight') {
            showNextImage();
        }
    }
});

// Rating System
class MovieRating {
    storageKey = 'movieRatings';
    dialogModal = null;
    dialogModalElement = null;
    dialogPendingResult = null;
    dialogResolve = null;

    constructor() {
        this.init();
    }

    init() {
        this.loadRatings();
        this.initDialogModal();
        this.setupStarInteractions();
        this.setupRatingCells();
        this.setupClearButton();
        this.setupExportImportButtons();
        this.updateMovieStats();
        // Les graphiques ne sont calculés qu'à l'ouverture de la popin
        $('#statsModal').on('show.bs.modal', () => this.renderStatsModal());
    }

    // Single delegated listener instead of binding click/mouseenter/mouseleave on every star of every row.
    setupStarInteractions() {
        const $tbody = $('#liste tbody');
        $tbody.off('.starRating');

        $tbody.on('click.starRating', '.star-rating .star', (event) => {
            const $star = $(event.currentTarget);
            const $container = $star.closest('.star-rating');
            const movieTitle = $container.attr('data-movie-title');
            const imdbId = $container.attr('data-imdb-id') || null;
            const rating = Number.parseInt($star.attr('data-rating'), 10);
            this.setRating(movieTitle, rating, imdbId);
        });

        $tbody.on('mouseenter.starRating', '.star-rating .star', (event) => {
            const $star = $(event.currentTarget);
            const $container = $star.closest('.star-rating');
            const rating = Number.parseInt($star.attr('data-rating'), 10);
            this.highlightStars($container, rating);
        });

        $tbody.on('mouseleave.starRating', '.star-rating .star', (event) => {
            const $container = $(event.currentTarget).closest('.star-rating');
            const currentRating = Number.parseInt($container.attr('data-current-rating'), 10) || 0;
            this.highlightStars($container, currentRating);
        });
    }

    initDialogModal() {
        this.dialogModalElement = document.getElementById('appDialogModal');
        if (!this.dialogModalElement || typeof bootstrap === 'undefined') {
            return;
        }

        this.dialogModal = new bootstrap.Modal(this.dialogModalElement);

        $('#appDialogConfirm').on('click', () => {
            this.dialogPendingResult = true;
            this.dialogModal.hide();
        });

        $('#appDialogCancel').on('click', () => {
            this.dialogPendingResult = false;
            this.dialogModal.hide();
        });

        $('#appDialogModal').on('hidden.bs.modal', () => {
            const result = this.dialogPendingResult === true;
            this.dialogPendingResult = null;

            if (this.dialogResolve) {
                const resolve = this.dialogResolve;
                this.dialogResolve = null;
                resolve(result);
            }
        });
    }

    showDialog(message, {
        title = 'Information',
        confirmText = 'OK',
        confirmClass = 'btn-primary',
        showCancel = false,
        cancelText = 'Annuler',
        dialogType = 'info'
    } = {}) {
        if (!this.dialogModal || !this.dialogModalElement) {
            return Promise.resolve(!showCancel);
        }

        // If a dialog is already pending, close it before opening another one.
        if (this.dialogResolve) {
            const previousResolve = this.dialogResolve;
            this.dialogResolve = null;
            previousResolve(false);
        }

        this.dialogPendingResult = null;
        const iconByType = {
            info: 'ℹ️',
            warning: '⚠️',
            danger: '🗑️'
        };
        const dialogIcon = iconByType[dialogType] || iconByType.info;
        $('#appDialogIcon').text(dialogIcon);
        $('#appDialogTitle').contents().filter(function() {
            return this.nodeType === Node.TEXT_NODE;
        }).remove();
        $('#appDialogTitle').append(document.createTextNode(title));
        $('#appDialogMessage').text(message);
        this.dialogModalElement.classList.remove('app-dialog-info', 'app-dialog-warning', 'app-dialog-danger');
        this.dialogModalElement.classList.add(`app-dialog-${dialogType}`);

        const $confirm = $('#appDialogConfirm');
        $confirm.text(confirmText);
        $confirm.removeClass('btn-primary btn-danger btn-success btn-warning btn-info btn-dark');
        $confirm.addClass(confirmClass);

        const $cancel = $('#appDialogCancel');
        $cancel.text(cancelText);
        $cancel.toggleClass('d-none', !showCancel);

        return new Promise((resolve) => {
            this.dialogResolve = resolve;
            this.dialogModal.show();
        });
    }

    showInfoDialog(message, title = 'Information') {
        return this.showDialog(message, {
            title,
            showCancel: false,
            confirmText: 'OK',
            confirmClass: 'btn-primary',
            dialogType: 'info'
        });
    }

    showConfirmDialog(message, title = 'Confirmation', confirmText = 'Confirmer', confirmClass = 'btn-danger', dialogType = 'danger') {
        return this.showDialog(message, {
            title,
            showCancel: true,
            confirmText,
            confirmClass,
            cancelText: 'Annuler',
            dialogType
        });
    }

    loadRatings() {
        try {
            const ratings = localStorage.getItem(this.storageKey);
            return ratings ? JSON.parse(ratings) : {};
        } catch (err) {
            console.error('Error loading ratings:', err);
            return {};
        }
    }

    saveRating(movieTitle, rating, imdbId = null) {
        try {
            const ratings = this.loadRatings();
            
            // If we have an IMDb ID, use it as the key, otherwise fall back to title
            const key = imdbId || movieTitle;
            ratings[key] = {
                rating: rating,
                title: movieTitle,
                imdbId: imdbId,
                lastUpdated: new Date().toISOString()
            };
            
            localStorage.setItem(this.storageKey, JSON.stringify(ratings));
        } catch (err) {
            console.error('Error saving rating:', err);
        }
    }

    getRating(movieTitle, imdbId = null) {
        const ratings = this.loadRatings();
        const key = imdbId || movieTitle;
        const ratingData = ratings[key];
        
        // Handle both old format (direct number) and new format (object)
        if (typeof ratingData === 'number') {
            return ratingData;
        } else if (ratingData && typeof ratingData === 'object') {
            return ratingData.rating || 0;
        }
        
        return 0;
    }

    clearAllRatings() {
        try {
            localStorage.removeItem(this.storageKey);
            this.setupRatingCells(); // Refresh all rating displays
            this.updateMovieStats(); // Update statistics
        } catch (err) {
            console.error('Error clearing ratings:', err);
        }
    }

    getTotalMovieCount() {
        return getAllRows().length;
    }

    getRatedMovieCount() {
        const ratings = this.loadRatings();
        return Object.values(ratings).filter(rating => {
            // Handle both old format (direct number) and new format (object)
            const ratingValue = typeof rating === 'number' ? rating : (rating.rating || 0);
            return ratingValue > 0;
        }).length;
    }

    getAverageRating() {
        const ratings = this.loadRatings();
        const validRatings = Object.values(ratings).map(rating => {
            // Handle both old format (direct number) and new format (object)
            return typeof rating === 'number' ? rating : (rating.rating || 0);
        }).filter(rating => rating > 0);
        
        if (validRatings.length === 0) return '0.0';
        
        const sum = validRatings.reduce((acc, rating) => acc + rating, 0);
        return (sum / validRatings.length).toFixed(1);
    }

    // Nombre de films par type d'award
    getAwardCounts() {
        const counts = {};
        for (const row of getAllRows()) {
            const type = getCell(row, COL.award).attr('type');
            if (type) counts[type] = (counts[type] || 0) + 1;
        }
        return counts;
    }

    getSummary() {
        const countsByAward = this.getAwardCounts();
        return {
            totalMovies: this.getTotalMovieCount(),
            ratedMovies: this.getRatedMovieCount(),
            averageRating: this.getAverageRating(),
            countsByAward,
            awardedMovies_2025: Object.entries(countsByAward)
                .reduce((sum, [type, count]) => (type.endsWith('-2025') ? sum + count : sum), 0)
        };
    }

    updateMovieStats() {
        const { totalMovies, ratedMovies, averageRating, awardedMovies_2025 } = this.getSummary();
        
        // Version compacte pour le footer (une seule ligne)
        let statsTextFooter = `${totalMovies} films au total`;
        statsTextFooter += ` • ${awardedMovies_2025} award 2025`;
        statsTextFooter += ` • ${totalMovies - awardedMovies_2025} films sans award`;
        
        if (ratedMovies > 0) {
            const percentage = ((ratedMovies / totalMovies) * 100).toFixed(1);
            statsTextFooter += ` • ${ratedMovies} films notés (${percentage}%)`;
            statsTextFooter += ` • Note moyenne: ${averageRating}/10 ⭐`;
        } else {
            statsTextFooter += ` • Aucun film noté`;
        }
        
        // Afficher les stats compactes en pied de page + lien vers popin
        $('#movieStats').html(`${statsTextFooter} <br> <a href="#" class="link-light" data-bs-toggle="modal" data-bs-target="#statsModal">Statistiques</a>`);
    }

    renderStatsModal() {
        const { totalMovies, ratedMovies, averageRating, awardedMovies_2025, countsByAward } = this.getSummary();
        const rows = getAllRows();

        // Version multi-lignes pour la popin (meilleure lisibilité)
        let statsTextModal = `<div class="stats-line"><strong>${totalMovies}</strong> films au total</div>`;
        statsTextModal += `<div class="stats-line"><strong>${awardedMovies_2025}</strong> award 2025</div>`;
        statsTextModal += `<div class="stats-line"><strong>${totalMovies - awardedMovies_2025}</strong> films sans award</div>`;
        
        if (ratedMovies > 0) {
            const percentage = ((ratedMovies / totalMovies) * 100).toFixed(1);
            statsTextModal += `<div class="stats-line"><strong>${ratedMovies}</strong> films notés (<strong>${percentage}%</strong>) • Note moyenne: <strong>${averageRating}/10</strong> ⭐</div>`;
        } else {
            statsTextModal += `<div class="stats-line">Aucun film noté</div>`;
        }
        
        // Comptage des awards par type
        const awardCounts = {
            'or-2025': { count: countsByAward['or-2025'] || 0, label: 'Ninja d\'Or', icon: '⭐', color: '#FFD700' },
            'cringe-2025': { count: countsByAward['cringe-2025'] || 0, label: 'Cringe', icon: '😬', color: '#32CD32' },
            'kong-2025': { count: countsByAward['kong-2025'] || 0, label: 'Un petit truc en plus', icon: '🦧', color: '#FF69B4' },
            'jaquette-2025': { count: countsByAward['jaquette-2025'] || 0, label: 'CarJaquette', icon: '🎬', color: '#00CED1' },
            'nanarvet-2025': { count: countsByAward['nanarvet-2025'] || 0, label: 'Nanarvet', icon: '💀', color: '#DC143C' }
        };
        
        // Générer le bloc de statistiques d'awards
        const maxAwardCount = Math.max(...Object.values(awardCounts).map(a => a.count));
        const totalAwards = Object.values(awardCounts).reduce((sum, a) => sum + a.count, 0);
        let awardsBlock = `<div class="stats-block"><div class="stats-legend"><span class="legend-icon" aria-hidden="true">🏆</span>Répartition des awards 2025 — total: ${totalAwards}</div>`;
        awardsBlock += '<div class="awards-bars">';
        
        for (const [type, data] of Object.entries(awardCounts)) {
            if (data.count > 0) {
                const percentage = maxAwardCount > 0 ? (data.count / maxAwardCount * 100) : 0;
                awardsBlock += `<div class="award-bar-row">`;
                awardsBlock += `<span class="award-bar-label"><span class="award-icon">${data.icon}</span> ${data.label}</span>`;
                awardsBlock += `<div class="award-bar-container">`;
                const widthClass = `w-pct-${Math.max(0, Math.min(100, Math.round(percentage)))}`;
                const bgClass = `award-bg-${type}`;
                awardsBlock += `<div class="award-bar ${widthClass} ${bgClass}"></div>`;
                awardsBlock += `<span class="award-bar-value">${data.count}</span>`;
                awardsBlock += `</div>`;
                awardsBlock += `</div>`;
            }
        }
        
        awardsBlock += '</div></div>';
        
        // Comptage des films par année basé sur la colonne Date
        const yearCountsByDate = {};
        rows.forEach((row) => {
            const dateCell = getCell(row, COL.date);
            if (!dateCell.length) return;

            // Priorité à data-sort-value (format YYYY-MM-DD)
            const sortValue = dateCell.attr('data-sort-value');
            let yearNum = NaN;
            if (sortValue && /^\d{4}-\d{2}-\d{2}$/.test(sortValue)) {
                yearNum = parseInt(sortValue.slice(0, 4), 10);
            } else {
                const txt = dateCell.text().trim();
                // Essayer YYYY-MM-DD ou DD/MM/YYYY
                const mUs = txt.match(/^(\d{4})-(\d{2})-(\d{2})/);
                const mFr = txt.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
                if (mUs) {
                    yearNum = parseInt(mUs[1], 10);
                } else if (mFr) {
                    yearNum = parseInt(mFr[3], 10);
                }
            }

            if (!isNaN(yearNum)) {
                yearCountsByDate[yearNum] = (yearCountsByDate[yearNum] || 0) + 1;
            }
        });

        const sortedYearsByDate = Object.keys(yearCountsByDate)
            .map(y => parseInt(y, 10))
            .filter(y => !isNaN(y))
            .sort((a, b) => a - b);

        const perYearLine = sortedYearsByDate.length
            ? 'Par année de visionnage : ' + sortedYearsByDate.map(y => `${y} (${yearCountsByDate[y]})`).join(', ')
            : 'Par année de visionnage : —';

        // Générer un mini graphique SVG (visionnage)
        const graphHtmlByDate = this.generateYearMiniGraph(yearCountsByDate, sortedYearsByDate);

        // Comptage des films par année de production (colonne année)
        const yearCountsByAnnee = {};
        rows.forEach((row) => {
            const anneeCell = getCell(row, COL.annee);
            if (!anneeCell.length) return;

            const anneeText = anneeCell.text().trim();
            const yearNum = parseInt(anneeText, 10);
            
            if (!isNaN(yearNum)) {
                yearCountsByAnnee[yearNum] = (yearCountsByAnnee[yearNum] || 0) + 1;
            }
        });

        const sortedYearsByAnnee = Object.keys(yearCountsByAnnee)
            .map(y => parseInt(y, 10))
            .filter(y => !isNaN(y))
            .sort((a, b) => a - b);

        // Générer un mini graphique SVG (production)
        const graphHtmlByAnnee = this.generateYearMiniGraph(yearCountsByAnnee, sortedYearsByAnnee);

        // Légendes et plages d'années
        const dateRangeLabel = sortedYearsByDate.length ? `${sortedYearsByDate[0]}–${sortedYearsByDate[sortedYearsByDate.length - 1]}` : '—';
        const anneeRangeLabel = sortedYearsByAnnee.length ? `${sortedYearsByAnnee[0]}–${sortedYearsByAnnee[sortedYearsByAnnee.length - 1]}` : '—';

        const graphDateBlock = `<div class="stats-block"><div class="stats-legend"><span class="legend-icon" aria-hidden="true">📅</span>Films/an (visionnage) — plage: ${dateRangeLabel} • Couleur: année</div>${graphHtmlByDate}</div>`;
        const graphAnneeBlock = `<div class="stats-block"><div class="stats-legend"><span class="legend-icon" aria-hidden="true">🎬</span>Films/an (production) — plage: ${anneeRangeLabel} • Couleur: année</div>${graphHtmlByAnnee}</div>`;

        // ===== Statistiques temporelles =====
        // Décennie la plus représentée (années de production)
        const decadeCounts = {};
        for (const [year, count] of Object.entries(yearCountsByAnnee)) {
            const decade = Math.floor(parseInt(year) / 10) * 10;
            decadeCounts[decade] = (decadeCounts[decade] || 0) + count;
        }
        
        let topDecade = null;
        let maxDecadeCount = 0;
        for (const [decade, count] of Object.entries(decadeCounts)) {
            if (count > maxDecadeCount) {
                maxDecadeCount = count;
                topDecade = parseInt(decade);
            }
        }
        
        const topDecadeLabel = topDecade !== null ? `${topDecade}s (${maxDecadeCount} films)` : '—';
        
        // Corrélation année de production vs awards - par type d'award
        const decadeAwardsByType = {};
        rows.forEach((row) => {
            const anneeCell = getCell(row, COL.annee);
            const awardCell = getCell(row, COL.award).filter('[type$="-2025"]');
            
            if (anneeCell.length && awardCell.length) {
                const anneeText = anneeCell.text().trim();
                const yearNum = parseInt(anneeText, 10);
                const awardType = awardCell.attr('type');
                
                if (!isNaN(yearNum) && awardType) {
                    const decade = Math.floor(yearNum / 10) * 10;
                    
                    if (!decadeAwardsByType[decade]) {
                        decadeAwardsByType[decade] = {};
                    }
                    
                    decadeAwardsByType[decade][awardType] = (decadeAwardsByType[decade][awardType] || 0) + 1;
                }
            }
        });
        
        const sortedDecades = Object.keys(decadeAwardsByType)
            .map(d => parseInt(d, 10))
            .filter(d => !isNaN(d))
            .sort((a, b) => a - b);
        
        // Définition des couleurs par type d'award
        const awardTypeColors = {
            'or-2025': '#FFD700',
            'cringe-2025': '#32CD32',
            'kong-2025': '#FF69B4',
            'jaquette-2025': '#00CED1',
            'nanarvet-2025': '#DC143C'
        };
        
        let decadeAwardsHtml = '';
        if (sortedDecades.length > 0) {
            // Calculer le maximum total par décennie
            let maxDecadeTotal = 0;
            for (const decade of sortedDecades) {
                const total = Object.values(decadeAwardsByType[decade]).reduce((sum, count) => sum + count, 0);
                if (total > maxDecadeTotal) maxDecadeTotal = total;
            }
            
            decadeAwardsHtml = '<div class="decade-awards-bars">';
            
            for (const decade of sortedDecades) {
                const awardsInDecade = decadeAwardsByType[decade];
                const totalCount = Object.values(awardsInDecade).reduce((sum, count) => sum + count, 0);
                const totalPercentage = maxDecadeTotal > 0 ? (totalCount / maxDecadeTotal * 100) : 0;
                
                decadeAwardsHtml += `<div class="award-bar-row">`;
                decadeAwardsHtml += `<span class="award-bar-label">${decade}s</span>`;
                decadeAwardsHtml += `<div class="award-bar-container">`;
                const totalWidthClass = `w-pct-${Math.max(0, Math.min(100, Math.round(totalPercentage)))}`;
                decadeAwardsHtml += `<div class="decade-stacked-bar ${totalWidthClass}">`;
                
                // Créer les segments empilés proportionnellement
                for (const [awardType, count] of Object.entries(awardsInDecade)) {
                    const segmentPercentage = (count / totalCount * 100);
                    const segWidthClass = `w-pct-${Math.max(0, Math.min(100, Math.round(segmentPercentage)))}`;
                    const segColorClass = `decade-seg-${awardType}`;
                    decadeAwardsHtml += `<div class="decade-bar-segment ${segWidthClass} ${segColorClass}" title="${awardType}: ${count}"></div>`;
                }
                
                decadeAwardsHtml += `</div>`;
                decadeAwardsHtml += `<span class="award-bar-value">${totalCount}</span>`;
                decadeAwardsHtml += `</div>`;
                decadeAwardsHtml += `</div>`;
            }
            
            decadeAwardsHtml += '</div>';
        } else {
            decadeAwardsHtml = '<div class="no-awards">Aucun film primé</div>';
        }
        
        const temporalStatsBlock = `<div class="stats-block">
            <div class="temporal-inner">
                <div class="temporal-header">
                    <strong>Décennie la plus représentée:</strong> ${topDecadeLabel}
                </div>
                <div>
                    <strong>Awards par décennie (production):</strong>
                </div>
                ${decadeAwardsHtml}
            </div>
        </div>`;

        // Préparer le contenu de la popin: stats multi-lignes (header) + awards + légendes + graphes, séparés par une ligne
        const statsHtml = `<div class="stats-header">${statsTextModal}</div>${awardsBlock}<div class="stats-separator"></div>${graphDateBlock}<div class="stats-separator"></div>${graphAnneeBlock}<div class="stats-separator"></div>${temporalStatsBlock}`;
        // Injecter dans la modal
        $('#statsModalContent').html(statsHtml);
    }

    // Crée un mini graphique en barres (SVG) des films par année
    generateYearMiniGraph(yearCounts, years) {
        if (!years || years.length === 0) return '';

        const counts = years.map(y => yearCounts[y] || 0);
        const max = Math.max(...counts);
        if (max === 0) return '';

        // Dimensions du sparkline (augmentées pour la popin)
        const barWidth = 12; // px
        const gap = 4;       // px
        const height = 80;   // px 
        const width = years.length * (barWidth + gap) + gap;

        // Couleurs harmonisées pour la modal
        const barStroke = '#495057';            // contour gris cohérent avec légendes
        const baselineColor = '#dee2e6';        // ligne de base Bootstrap grey

        // Couleur déterministe par année (HSL harmonisé)
        const yearColor = (year) => {
            const hue = (year * 29) % 360; // 29 pour une bonne dispersion
            return `hsl(${hue}, 75%, 50%)`; // saturation réduite, luminosité ajustée
        };

        // Construire les <rect> pour chaque année
        let rects = '';
        for (let i = 0; i < years.length; i++) {
            const y = years[i];
            const c = counts[i];
            const h = Math.max(1, Math.round((c / max) * height));
            const x = i * (barWidth + gap) + gap;
            const yPos = height - h;
            const fill = yearColor(y);
            rects += `<rect x="${x}" y="${yPos}" width="${barWidth}" height="${h}" rx="1" ry="1" fill="${fill}" stroke="${barStroke}" stroke-width="0.5"><title>${y}: ${c} film(s)</title></rect>`;
        }

        // Ajouter une ligne de base discrète
        const baseline = `<line x1="0" y1="${height}" x2="${width}" y2="${height}" stroke="${baselineColor}" stroke-width="1" opacity="0.6" />`;

        // Conteneur SVG inline
        const svg = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-label="Films par année (mini graphique)" role="img" class="stats-graph">${baseline}${rects}</svg>`;
        return svg;
    }

    createStarRating(movieTitle, currentRating = 0, imdbId = null) {
        const container = $('<div>')
            .addClass('star-rating')
            .attr('data-movie-title', movieTitle)
            .attr('data-current-rating', currentRating)
            .attr('data-imdb-id', imdbId || '');
        
        // Create 10 stars (for 1-10 rating). Click/hover are handled by a single delegated listener.
        for (let i = 1; i <= 10; i++) {
            const star = $('<span>')
                .addClass('star')
                .attr('data-rating', i)
                .html('★');
            
            if (i <= currentRating) {
                star.addClass('filled');
            }
            
            container.append(star);
        }

        // Add rating display
        if (currentRating > 0) {
            const display = $('<span>')
                .addClass('rating-display')
                .text(`${currentRating}/10`);
            container.append(display);
        }

        // Hidden numeric value used for sorting by DataTables (prepend so text starts with number)
        const sortValue = $('<span>').addClass('rating-sort').text(currentRating || 0);
        container.prepend(sortValue);

        return container;
    }

    highlightStars(container, rating) {
        container.find('.star').each(function(index) {
            const star = $(this);
            star.removeClass('filled hover');
            
            if (index < rating) {
                star.addClass('hover');
            }
        });
    }

    setRating(movieTitle, rating, imdbId = null) {
        this.saveRating(movieTitle, rating, imdbId);
        
        // Update the display for this movie
        // Find the row by IMDb ID, or by title if there is none
        const row = getAllRows().find((candidate) => (imdbId
            ? candidate.dataset.imdbId === imdbId
            : $(candidate).find('td[title], td[titre]').text() === movieTitle));
        const ratingCell = row ? getCell(row, COL.note) : $();
        
        if (ratingCell.length) {
            const newRatingDisplay = this.createStarRating(movieTitle, rating, imdbId);
            ratingCell.html(newRatingDisplay);
            // Update numeric sort value used by DataTables
            ratingCell.attr('data-order', rating || 0);
            // Redraw table so sorting can take new value into account
            try {
                if (typeof table !== 'undefined' && table) {
                    // Invalidate the DataTables cached data for this row so it re-reads the DOM
                    try {
                        table.row(row).invalidate().draw(false);
                    } catch (err) {
                        // Fallback: if row invalidation fails, do a full draw
                        table.draw(false);
                    }
                }
            } catch (e) {
                // ignore if DataTable not initialized yet
            }
        }
        
        // Update movie statistics
        this.updateMovieStats();
    }

    setupRatingCells() {
        for (const row of getAllRows()) {
            const $firstCell = getCell(row, COL.note);
            const movieTitle = $(row).find('td[title], td[titre]').text();
            const imdbId = row.dataset.imdbId || null;
            
            if (movieTitle && $firstCell.length) {
                const currentRating = this.getRating(movieTitle, imdbId);
                const ratingDisplay = this.createStarRating(movieTitle, currentRating, imdbId);
                $firstCell.html(ratingDisplay);
                // Store numeric rating for DataTables sorting (orthogonal data)
                $firstCell.attr('data-order', currentRating || 0);
            }
        }
        // If DataTables has already been initialized, invalidate cached rows so it re-reads the DOM/html
        try {
            if (typeof table !== 'undefined' && table) {
                table.rows().invalidate().draw(false);
            }
        } catch (e) {
            // ignore if DataTable not ready
        }
    }

    setupClearButton() {
        $('#clearRatings').on('click', async () => {
            const confirmed = await this.showConfirmDialog(
                'Êtes-vous sûr de vouloir effacer toutes les notes ?',
                'Confirmer la suppression',
                'Effacer'
            );

            if (confirmed) {
                this.clearAllRatings();
            }
        });
    }

    setupExportImportButtons() {
        // Export button
        $('#exportRatings').on('click', () => {
            this.exportRatings();
        });

        // Import button triggers file input
        $('#importRatings').on('click', () => {
            $('#importFile').click();
        });

        // File input change handler
        $('#importFile').on('change', (event) => {
            const file = event.target.files[0];
            if (file) {
                this.importRatings(file);
            }
            // Reset file input
            event.target.value = '';
        });
    }

    generateSecureHash(data) {
        // Simple hash function for data integrity verification
        let hash = 0;
        const str = JSON.stringify(data);
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash; // Convert to 32-bit integer
        }
        return hash.toString(16);
    }

    validateRatingsData(data) {
        // Validate the structure and content of ratings data
        if (!data || typeof data !== 'object') {
            return false;
        }

        // Check if it has the expected structure
        if (!data.ratings || !data.metadata || !data.checksum) {
            return false;
        }

        // Verify checksum
        const expectedChecksum = this.generateSecureHash(data.ratings);
        if (data.checksum !== expectedChecksum) {
            console.error('Data integrity check failed');
            return false;
        }

        // Validate ratings data structure
        const ratings = data.ratings;
        if (typeof ratings !== 'object') {
            return false;
        }

        // Validate each rating entry
        for (const [key, ratingData] of Object.entries(ratings)) {
            if (typeof key !== 'string' || key.trim() === '') {
                return false;
            }
            
            // Handle both old format (direct number) and new format (object)
            if (typeof ratingData === 'number') {
                // Old format validation
                if (ratingData < 0 || ratingData > 10 || !Number.isInteger(ratingData)) {
                    return false;
                }
            } else if (typeof ratingData === 'object' && ratingData !== null) {
                // New format validation
                if (!Object.prototype.hasOwnProperty.call(ratingData, 'rating') || !Object.prototype.hasOwnProperty.call(ratingData, 'title')) {
                    return false;
                }
                if (typeof ratingData.rating !== 'number' || ratingData.rating < 0 || ratingData.rating > 10 || !Number.isInteger(ratingData.rating)) {
                    return false;
                }
                if (typeof ratingData.title !== 'string' || ratingData.title.trim() === '') {
                    return false;
                }
                // imdbId is optional, but if present should be a string
                if (ratingData.imdbId !== null && ratingData.imdbId !== undefined && typeof ratingData.imdbId !== 'string') {
                    return false;
                }
            } else {
                return false;
            }
        }

        return true;
    }

    exportRatings() {
        try {
            const ratings = this.loadRatings();
            const ratedCount = this.getRatedMovieCount();
            
            const exportData = {
                ratings: ratings,
                metadata: {
                    exportDate: new Date().toISOString(),
                    version: '1.0'
                },
                checksum: this.generateSecureHash(ratings)
            };

            const jsonString = JSON.stringify(exportData, null, 2);
            const blob = new Blob([jsonString], { type: 'application/json' });
            const url = URL.createObjectURL(blob);

            // Create download link
            const link = document.createElement('a');
            link.href = url;
            link.download = `nanardi-ratings-${new Date().toISOString().split('T')[0]}.json`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            
            // Clean up URL object
            URL.revokeObjectURL(url);

            this.showInfoDialog(`Export réussi ! ${ratedCount} notes exportées.`, 'Export terminé');

        } catch (error) {
            console.error('Export failed:', error);
            this.showInfoDialog('Erreur lors de l\'export. Veuillez réessayer.', 'Erreur d\'export');
        }
    }

    importRatings(file) {
        // Validate file type and size
        if (!file.type.includes('json')) {
            this.showInfoDialog('Veuillez sélectionner un fichier JSON valide.', 'Import impossible');
            return;
        }

        if (file.size > 1024 * 1024) { // 1MB limit
            this.showInfoDialog('Le fichier est trop volumineux (limite: 1MB).', 'Import impossible');
            return;
        }

        file.text()
            .then(async (text) => {
                try {
                    const importData = JSON.parse(text);
                    
                    // Validate the imported data
                    if (!this.validateRatingsData(importData)) {
                        throw new Error('Invalid data format or corrupted file');
                    }

                    // Confirm import with user
                    const metadata = importData.metadata;
                    const ratedMovies = Object.keys(importData.ratings).length;
                    const message = `Voulez-vous importer les notes ?\n\n` +
                        `Date d'export: ${new Date(metadata.exportDate).toLocaleDateString('fr-FR')}\n` +
                        `Films notés: ${ratedMovies}\n\n` +
                        `⚠️ Cela remplacera vos notes actuelles !`;

                    const confirmed = await this.showConfirmDialog(
                        message,
                        'Confirmer l\'import',
                        'Importer',
                        'btn-primary',
                        'warning'
                    );

                    if (confirmed) {
                        // Save the imported ratings
                        localStorage.setItem(this.storageKey, JSON.stringify(importData.ratings));
                        
                        // Refresh the display
                        this.setupRatingCells();
                        this.updateMovieStats();
                        const ratedCount = this.getRatedMovieCount();
                        
                        this.showInfoDialog(`Import réussi ! ${ratedCount} notes importées.`, 'Import terminé');
                    }

                } catch (error) {
                    console.error('Import failed:', error);
                    this.showInfoDialog(
                        'Erreur lors de l\'import. Le fichier est peut-être corrompu ou invalide.',
                        'Erreur d\'import'
                    );
                }
            })
            .catch(() => {
                this.showInfoDialog('Erreur lors de la lecture du fichier.', 'Erreur de lecture');
            });
    }
}

// Event listener for tier image click to open modal
$(document).ready(function() {
    $('#tierImage').on('click', function() {
        $('#tierModal').modal('show');
    });
});
