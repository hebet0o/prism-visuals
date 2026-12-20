import { useState, useEffect, useRef } from 'react'
import { preparePreviews } from '../utils/galleryPreviews'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import pb from '../utils/pocketbase'
import { useReviews } from '../hooks/useReviews'
import { useInquiries } from '../hooks/useInquiries'
import { useAdminFileToken } from '../hooks/useAdminFileToken'
import { slugify } from '../utils/helpers'
import GalleryPasswordForm from '../components/GalleryPasswordForm'
import LoadingSpinner from '../components/LoadingSpinner'

const AdminDashboard = () => {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { token: fileToken, error: fileTokenError } = useAdminFileToken()
  const latestToken = useRef(fileToken)
  useEffect(() => { latestToken.current = fileToken }, [fileToken])
  const [previewQueue, setPreviewQueue] = useState([])
  const [progress, setProgress] = useState(null)
  const currentJob = previewQueue[0]
  useEffect(() => {
    if (!currentJob) return
    const controller = new AbortController()
    setProgress(null)
    preparePreviews(pb, currentJob, () => latestToken.current, controller.signal, setProgress)
      .catch(() => setProgress({ failed: 1 }))
      .finally(() => {
        if (!controller.signal.aborted) setPreviewQueue(queue => queue.slice(1))
      })
    return () => controller.abort()
  }, [currentJob])
  const { reviews, deleteReview, toggleReviewVisibility, isLoading: reviewsLoading } = useReviews({ admin: true })
  const {
    inquiries,
    isLoading: inquiriesLoading,
    error: inquiriesError,
    updateInquiryStatus,
    deleteInquiry,
    newCount: newInquiriesCount
  } = useInquiries()
  const [inquiryFilter, setInquiryFilter] = useState('all')
  const [deletingInquiryId, setDeletingInquiryId] = useState(null)
  const [updatingInquiryId, setUpdatingInquiryId] = useState(null)
  const [activeTab, setActiveTab] = useState('dashboard')
  const [galleries, setGalleries] = useState([])
  const [galleriesLoading, setGalleriesLoading] = useState(true)
  const [showCreateGallery, setShowCreateGallery] = useState(false)
  const GALLERY_TYPES = ['portrait', 'event', 'commercial', 'video', 'wedding']
  const [galleryForm, setGalleryForm] = useState({
    name: '',
    slug: '',
    type: 'portrait',
    isVisible: false,
    images: []
  })
  const [galleryFormLoading, setGalleryFormLoading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(null) // { done, total } | null
  const [fileInputKey, setFileInputKey] = useState(0)
  const [editingGallery, setEditingGallery] = useState(null)
  const [deletingGalleryId, setDeletingGalleryId] = useState(null)
  const [togglingReviewId, setTogglingReviewId] = useState(null)
  const [deletingReviewId, setDeletingReviewId] = useState(null)
  const [togglingGalleryId, setTogglingGalleryId] = useState(null)
  const [managingPicturesGalleryId, setManagingPicturesGalleryId] = useState(null)
  const [galleryPictures, setGalleryPictures] = useState([])
  const [picturesLoading, setPicturesLoading] = useState(false)
  // Map<pictureId, boolean> — local draft of desired visibility, not yet saved
  const [pendingVisibility, setPendingVisibility] = useState({})
  const [committingPictures, setCommittingPictures] = useState(false)
  const [settingCoverId, setSettingCoverId] = useState(null)

  const handleSetCoverPhoto = async (galleryId, pictureId) => {
    setSettingCoverId(pictureId)
    try {
      await pb.collection('galleries').update(galleryId, { coverId: pictureId })
      sessionStorage.setItem(`gallery_cover_${galleryId}`, pictureId)
      setGalleries((prev) =>
        prev.map((g) => (g.id === galleryId ? { ...g, coverId: pictureId } : g))
      )
    } catch (err) {
      console.error('Failed to update cover photo:', err)
      sessionStorage.setItem(`gallery_cover_${galleryId}`, pictureId)
      setGalleries((prev) =>
        prev.map((g) => (g.id === galleryId ? { ...g, coverId: pictureId } : g))
      )
    } finally {
      setSettingCoverId(null)
    }
  }

  // Auto-generate slug when name changes
  useEffect(() => {
    if (galleryForm.name) {
      const generatedSlug = slugify(galleryForm.name)
      setGalleryForm(prev => ({ ...prev, slug: generatedSlug }))
    }
  }, [galleryForm.name])

  useEffect(() => {
    loadGalleries()
  }, [])

  const loadGalleries = async () => {
    try {
      const records = await pb.collection('galleries').getFullList({
        sort: '-created',
        expand: 'createdBy'
      })
      setGalleries(records)
    } catch (error) {
      console.error('Failed to load galleries:', error)
    } finally {
      setGalleriesLoading(false)
    }
  }

  const handleCreateGallery = async (e) => {
    e.preventDefault()
    setGalleryFormLoading(true)
    setUploadProgress(null)

    try {
      const galleryData = {
        name: galleryForm.name,
        slug: galleryForm.slug,
        type: galleryForm.type,
        isVisible: galleryForm.isVisible,
        createdBy: pb.authStore.model?.id
      }

      const gallery = await pb.collection('galleries').create(galleryData)

      if (galleryForm.images.length > 0) {
        if (!await uploadGalleryImages(gallery, galleryForm.images)) return
      }

      setGalleryForm({ name: '', slug: '', type: 'portrait', isVisible: false, images: [] })
      setFileInputKey(k => k + 1)
      setShowCreateGallery(false)
      setUploadProgress(null)
      loadGalleries()

      alert(t('admin.galleries.createSuccess') || 'Gallery created successfully!')
    } catch (error) {
      console.error('Failed to create gallery:', error)
      alert(t('admin.galleries.createError') || 'Failed to create gallery')
    } finally {
      setGalleryFormLoading(false)
      setUploadProgress(null)
    }
  }

  const uploadGalleryImages = async (gallery, images) => {

    const total = images.length
    let done = 0
    setUploadProgress({ done: 0, total })

    const CONCURRENCY = 10
    const queue = [...images]
    const failed = []
    const uploaded = []

    const uploadOne = async (image) => {
      try {
        const formData = new FormData()
        formData.append('image', image)
        formData.append('gallery', gallery.id)
        formData.append('isVisible', 'false')
        uploaded.push(await pb.collection('pictures').create(formData))
      } catch (error) {
        const fields = Object.entries(error.response?.data || {})
          .map(([field, detail]) => [field, detail?.code, detail?.message].filter(Boolean).join(': '))
        const reason = fields.join('; ') || error.response?.message || error.message
        failed.push({ image, reason: [error.status, reason].filter(Boolean).join(' — ') })
      }
      done++
      setUploadProgress({ done, total })
    }

    const worker = async () => {
      while (queue.length) await uploadOne(queue.shift())
    }
    await Promise.all(Array.from({ length: Math.min(total, CONCURRENCY) }, worker))
    if (uploaded.length) setPreviewQueue(jobs => [...jobs, uploaded])

    if (failed.length > 0) {
      // The gallery already exists. Retry only failed files in edit mode.
      setEditingGallery(gallery)
      setGalleryForm(prev => ({ ...prev, images: failed.map(item => item.image) }))
      setUploadProgress(null)
      loadGalleries()
      const summary = t('admin.galleries.uploadFailed', { uploaded: total - failed.length, total })
      const details = failed.slice(0, 5).map(({ image, reason }) => image.name + ': ' + reason)
      alert([summary, ...details].join('\n'))
      return false
    }
    return true
  }

  const handleImageSelect = (e) => {
    const files = Array.from(e.target.files)
    setGalleryForm(prev => ({
      ...prev,
      images: [...prev.images, ...files]
    }))
    // Reset the input so the same folder can be re-picked and multiple folders accumulate correctly
    setFileInputKey(k => k + 1)
  }

  const removeImage = (index) => {
    setGalleryForm(prev => ({
      ...prev,
      images: prev.images.filter((_, i) => i !== index)
    }))
  }

  const handleLogout = () => {
    pb.authStore.clear()
    navigate('/')
  }

  const startEditingGallery = (gallery) => {
    setEditingGallery(gallery)
    setGalleryForm({
      name: gallery.name,
      slug: gallery.slug,
      type: gallery.type || 'portrait',
      isVisible: gallery.isVisible !== false,
      images: [] // Don't pre-populate images for editing
    })
    setShowCreateGallery(true)
  }

  const cancelEditing = () => {
    setEditingGallery(null)
    setGalleryForm({ name: '', slug: '', type: 'portrait', isVisible: false, images: [] })
    setShowCreateGallery(false)
  }

  const handleUpdateGallery = async (e) => {
    e.preventDefault()
    setGalleryFormLoading(true)

    try {
      // Update the gallery record
      const updateData = {
        name: galleryForm.name,
        slug: galleryForm.slug,
        type: galleryForm.type,
        isVisible: galleryForm.isVisible
      }

      await pb.collection('galleries').update(editingGallery.id, updateData)

      if (galleryForm.images.length > 0) {
        if (!await uploadGalleryImages(editingGallery, galleryForm.images)) return
      }

      // Reload galleries
      loadGalleries()

      // Reset form
      setEditingGallery(null)
      setGalleryForm({ name: '', slug: '', type: 'portrait', isVisible: false, images: [] })
      setFileInputKey(k => k + 1)
      setShowCreateGallery(false)

      alert(t('admin.galleries.updateSuccess') || 'Gallery updated successfully!')
    } catch (error) {
      console.error('Failed to update gallery:', error)
      alert(t('admin.galleries.updateError') || 'Failed to update gallery')
    } finally {
      setGalleryFormLoading(false)
    }
  }

  const handleDeleteGallery = async (galleryId, galleryName) => {
    const message = (t('admin.galleries.confirmDelete') || `Are you sure you want to delete the gallery "${galleryName}"? This action cannot be undone.`).replace('{{name}}', galleryName)
    if (window.confirm(message)) {
      setDeletingGalleryId(galleryId)
      try {
        // First delete all pictures in the gallery
        const pictures = await pb.collection('pictures').getFullList({
          filter: `gallery = "${galleryId}"`
        })

        for (const picture of pictures) {
          await pb.collection('pictures').delete(picture.id)
        }

        // Then delete the gallery
        await pb.collection('galleries').delete(galleryId)

        // Reload galleries
        loadGalleries()

        alert(t('admin.galleries.deleteSuccess') || 'Gallery deleted successfully!')
      } catch (error) {
        console.error('Failed to delete gallery:', error)
        alert(t('admin.galleries.deleteError') || 'Failed to delete gallery')
      } finally {
        setDeletingGalleryId(null)
      }
    }
  }

  const handleDeleteReview = async (reviewId) => {
    if (window.confirm(t('admin.reviews.confirmDelete') || 'Are you sure you want to delete this review?')) {
      setDeletingReviewId(reviewId)
      try {
        await deleteReview(reviewId)
      } catch (error) {
        alert(t('admin.reviews.deleteError') || 'Failed to delete review')
      } finally {
        setDeletingReviewId(null)
      }
    }
  }

  const handleToggleVisibility = async (reviewId, currentVisibility) => {
    setTogglingReviewId(reviewId)
    try {
      await toggleReviewVisibility(reviewId, !currentVisibility)
    } catch (error) {
      alert(t('admin.reviews.visibilityError') || 'Failed to update review visibility')
    } finally {
      setTogglingReviewId(null)
    }
  }

  const handleToggleGalleryVisibility = async (galleryId, currentVisibility) => {
    setTogglingGalleryId(galleryId)
    try {
      await pb.collection('galleries').update(galleryId, { isVisible: !currentVisibility })
      loadGalleries()
    } catch (error) {
      alert(t('admin.galleries.visibilityError') || 'Failed to update gallery visibility')
    } finally {
      setTogglingGalleryId(null)
    }
  }

  const loadGalleryPictures = async (galleryId) => {
    setPicturesLoading(true)
    try {
      const records = await pb.collection('pictures').getFullList({
        filter: `gallery = "${galleryId}"`,
        sort: 'created'
      })
      setGalleryPictures(records)
      // Initialise pending map from actual DB state — no unsaved changes yet
      const initial = {}
      records.forEach(p => { initial[p.id] = p.isVisible !== false })
      setPendingVisibility(initial)
    } catch (error) {
      console.error('Failed to load pictures:', error)
    } finally {
      setPicturesLoading(false)
    }
  }

  const toggleManagePictures = (galleryId) => {
    if (managingPicturesGalleryId === galleryId) {
      setManagingPicturesGalleryId(null)
      setGalleryPictures([])
      setPendingVisibility({})
    } else {
      setManagingPicturesGalleryId(galleryId)
      loadGalleryPictures(galleryId)
    }
  }

  // Instantly toggle the local draft — no network call yet
  const handleTogglePictureVisibility = (pictureId) => {
    setPendingVisibility(prev => ({ ...prev, [pictureId]: !prev[pictureId] }))
  }

  // Count how many pictures have a pending change vs their saved DB state
  const pendingChangeCount = galleryPictures.filter(
    p => (p.isVisible !== false) !== pendingVisibility[p.id]
  ).length

  // Fire all changed updates in parallel, then sync local picture records
  const commitPictureVisibility = async () => {
    const changed = galleryPictures.filter(
      p => (p.isVisible !== false) !== pendingVisibility[p.id]
    )
    if (changed.length === 0) return

    setCommittingPictures(true)
    try {
      await Promise.all(
        changed.map(p =>
          pb.collection('pictures').update(p.id, { isVisible: pendingVisibility[p.id] })
        )
      )
      // Sync the local picture list so the saved state reflects the commit
      setGalleryPictures(prev =>
        prev.map(p => ({ ...p, isVisible: pendingVisibility[p.id] }))
      )
    } catch (error) {
      console.error('Failed to commit picture visibility:', error)
      alert(t('admin.galleries.pictureVisibilityError') || 'Failed to update picture visibility')
    } finally {
      setCommittingPictures(false)
    }
  }

  const discardPictureChanges = () => {
    const reset = {}
    galleryPictures.forEach(p => { reset[p.id] = p.isVisible !== false })
    setPendingVisibility(reset)
  }

  const handleReplyInquiry = async (inquiry) => {
    const isHu = i18n.language === 'hu'
    const subject = encodeURIComponent(
      isHu
        ? `Re: Prism Visuals megkeresés - ${inquiry.service || 'Érdeklődés'}`
        : `Re: Prism Visuals enquiry - ${inquiry.service || 'Photography'}`
    )
    const quote = inquiry.message
      ? `\n\n---\n${isHu ? 'Eredeti megkeresésed' : 'Your original enquiry'}:\n${inquiry.message}`
      : ''
    const greeting = isHu
      ? `Kedves ${inquiry.name}!\n\nKöszönjük a megkeresést!`
      : `Dear ${inquiry.name},\n\nThank you for reaching out to Prism Visuals!`
    const body = encodeURIComponent(`${greeting}${quote}`)

    window.open(`mailto:${inquiry.email}?subject=${subject}&body=${body}`, '_blank')

    if (!inquiry.status || inquiry.status === 'new') {
      try {
        await updateInquiryStatus(inquiry.id, 'replied')
      } catch (err) {
        console.warn('Could not auto-update status to replied:', err)
      }
    }
  }

  const handleToggleInquiryStatus = async (inquiry) => {
    setUpdatingInquiryId(inquiry.id)
    try {
      const nextStatus = (!inquiry.status || inquiry.status === 'new') ? 'replied' : 'new'
      await updateInquiryStatus(inquiry.id, nextStatus)
    } catch (err) {
      console.error('Failed to toggle inquiry status:', err)
    } finally {
      setUpdatingInquiryId(null)
    }
  }

  const handleDeleteInquiry = async (id) => {
    if (!window.confirm(t('admin.inquiries.deleteConfirm') || 'Are you sure you want to delete this message?')) {
      return
    }
    setDeletingInquiryId(id)
    try {
      await deleteInquiry(id)
    } catch (err) {
      console.error('Failed to delete inquiry:', err)
    } finally {
      setDeletingInquiryId(null)
    }
  }

  const filteredInquiries = inquiries.filter((inquiry) => {
    if (inquiryFilter === 'new') return !inquiry.status || inquiry.status === 'new'
    if (inquiryFilter === 'replied') return inquiry.status === 'replied'
    return true
  })

  const tabs = [
    { id: 'dashboard', label: t('admin.tabs.dashboard') || 'Dashboard' },
    { id: 'inquiries', label: t('admin.tabs.inquiries') || 'Messages', count: newInquiriesCount },
    { id: 'reviews', label: t('admin.tabs.reviews') || 'Reviews' },
    { id: 'galleries', label: t('admin.tabs.galleries') || 'Galleries' },
  ]

  return (
    <div className="min-h-screen bg-brand-black">



      {/* Header */}
      <div className="bg-brand-dark border-b border-brand-charcoal">
        <div className="max-w-7xl mx-auto px-6 py-4">
          <div className="flex justify-between items-center">
            <h1 className="font-display text-2xl text-brand-warm">
              {t('admin.title') || 'Admin Dashboard'}
            </h1>
            <button
              onClick={handleLogout}
              className="px-4 py-2 bg-brand-charcoal hover:bg-brand-charcoal/80 text-brand-warm rounded-md transition-colors"
            >
              {t('admin.logout') || 'Logout'}
            </button>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="bg-brand-dark border-b border-brand-charcoal">
        <div className="max-w-7xl mx-auto px-6">
          <nav className="flex space-x-8">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`py-4 px-1 border-b-2 font-medium text-sm transition-colors flex items-center space-x-2 ${
                  activeTab === tab.id
                    ? 'border-brand-bronze text-brand-bronze'
                    : 'border-transparent text-brand-muted hover:text-brand-warm hover:border-brand-warm/50'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span className="px-1.5 py-0.5 text-xs bg-brand-bronze text-brand-black rounded-full font-bold">
                    {tab.count}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-7xl mx-auto px-6 py-8">
        {activeTab === 'dashboard' && (
          <div>
            <h2 className="font-display text-2xl text-brand-warm mb-6">
              {t('admin.dashboard.title') || 'Dashboard Overview'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              <div
                onClick={() => setActiveTab('inquiries')}
                className="bg-brand-dark p-6 rounded-lg cursor-pointer hover:border-brand-bronze/50 border border-transparent transition-colors"
              >
                <h3 className="font-heading text-lg text-brand-warm mb-2 flex items-center justify-between">
                  <span>{t('admin.dashboard.totalInquiries') || 'Messages'}</span>
                  {newInquiriesCount > 0 && (
                    <span className="text-xs bg-brand-bronze/20 text-brand-bronze px-2 py-0.5 rounded font-mono font-medium">
                      {newInquiriesCount} {t('admin.inquiries.new') || 'new'}
                    </span>
                  )}
                </h3>
                <p className="text-3xl font-display text-brand-bronze">
                  {inquiries.length}
                </p>
              </div>
              <div className="bg-brand-dark p-6 rounded-lg">
                <h3 className="font-heading text-lg text-brand-warm mb-2">
                  {t('admin.dashboard.totalReviews') || 'Total Reviews'}
                </h3>
                <p className="text-3xl font-display text-brand-bronze">
                  {reviews.length}
                </p>
              </div>
              <div className="bg-brand-dark p-6 rounded-lg">
                <h3 className="font-heading text-lg text-brand-warm mb-2">
                  {t('admin.dashboard.totalGalleries') || 'Total Galleries'}
                </h3>
                <p className="text-3xl font-display text-brand-bronze">
                  {galleries.length}
                </p>
              </div>
              <div className="bg-brand-dark p-6 rounded-lg">
                <h3 className="font-heading text-lg text-brand-warm mb-2">
                  {t('admin.dashboard.welcome') || 'Welcome'}
                </h3>
                <p className="text-brand-muted">
                  {pb.authStore.model?.email}
                </p>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'inquiries' && (
          <div>
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
              <div>
                <h2 className="font-display text-2xl text-brand-warm">
                  {t('admin.inquiries.title') || 'Client Messages & Enquiries'}
                </h2>
                <p className="text-brand-muted text-sm mt-1">
                  {t('admin.inquiries.subtitle') || 'Messages sent by clients through the website contact form.'}
                </p>
              </div>

              {/* Filter Tabs */}
              <div className="flex items-center space-x-2 bg-brand-dark p-1 rounded-md border border-brand-charcoal text-xs">
                <button
                  onClick={() => setInquiryFilter('all')}
                  className={`px-3 py-1.5 rounded transition-colors ${
                    inquiryFilter === 'all'
                      ? 'bg-brand-charcoal text-brand-warm font-medium'
                      : 'text-brand-muted hover:text-brand-warm'
                  }`}
                >
                  {t('admin.inquiries.all') || 'All'} ({inquiries.length})
                </button>
                <button
                  onClick={() => setInquiryFilter('new')}
                  className={`px-3 py-1.5 rounded transition-colors ${
                    inquiryFilter === 'new'
                      ? 'bg-brand-bronze text-brand-black font-semibold'
                      : 'text-brand-muted hover:text-brand-warm'
                  }`}
                >
                  {t('admin.inquiries.filterNew') || 'New'} ({newInquiriesCount})
                </button>
                <button
                  onClick={() => setInquiryFilter('replied')}
                  className={`px-3 py-1.5 rounded transition-colors ${
                    inquiryFilter === 'replied'
                      ? 'bg-brand-charcoal text-brand-warm font-medium'
                      : 'text-brand-muted hover:text-brand-warm'
                  }`}
                >
                  {t('admin.inquiries.filterReplied') || 'Replied'} ({inquiries.filter(i => i.status === 'replied').length})
                </button>
              </div>
            </div>

            {inquiriesLoading ? (
              <div className="text-brand-muted flex items-center space-x-2 py-8">
                <LoadingSpinner size="sm" />
                <span>{t('admin.inquiries.loading') || 'Loading messages...'}</span>
              </div>
            ) : inquiriesError ? (
              <div className="bg-red-950/30 border border-red-500/40 p-6 rounded-lg text-red-300">
                <p className="font-heading text-lg mb-1">{t('admin.inquiries.loadError') || 'Hiba az üzenetek betöltésekor'}</p>
                <p className="text-sm text-red-300/80">
                  {i18n.language === 'hu'
                    ? 'Ellenőrizd a PocketBase admin felületén az "inquiries" gyűjtemény API szabályait (List / View Rule: @request.auth.id != "").'
                    : 'Check the API rules for the "inquiries" collection in PocketBase admin (List / View Rule: @request.auth.id != "").'}
                </p>
              </div>
            ) : filteredInquiries.length === 0 ? (
              <div className="bg-brand-dark p-12 text-center rounded-lg border border-brand-charcoal text-brand-muted">
                <p className="font-heading text-lg mb-2">{t('admin.inquiries.empty') || 'No messages received yet.'}</p>
                <p className="text-sm">Client submissions from the website contact form will appear here automatically.</p>
              </div>
            ) : (
              <div className="space-y-6">
                {filteredInquiries.map((inquiry) => {
                  const isNew = !inquiry.status || inquiry.status === 'new'
                  const dateStr = inquiry.created ? new Date(inquiry.created).toLocaleString() : ''

                  return (
                    <div
                      key={inquiry.id}
                      className={`bg-brand-dark p-6 rounded-lg border transition-colors ${
                        isNew ? 'border-brand-bronze/60 bg-brand-dark/95' : 'border-brand-charcoal'
                      }`}
                    >
                      {/* Header */}
                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 mb-4 pb-3 border-b border-brand-charcoal">
                        <div className="flex items-center space-x-3">
                          <h3 className="font-heading text-lg text-brand-warm font-semibold">
                            {inquiry.name}
                          </h3>
                          <span
                            className={`text-xs px-2.5 py-0.5 rounded font-mono font-medium ${
                              isNew
                                ? 'bg-brand-bronze/20 text-brand-bronze border border-brand-bronze/40'
                                : 'bg-green-950/40 text-green-400 border border-green-500/30'
                            }`}
                          >
                            {isNew ? (t('admin.inquiries.new') || 'New') : (t('admin.inquiries.replied') || 'Replied')}
                          </span>
                        </div>
                        <div className="text-xs text-brand-muted font-mono">{dateStr}</div>
                      </div>

                      {/* Meta information row */}
                      <div className="flex flex-wrap gap-6 text-sm mb-4">
                        <div>
                          <span className="text-brand-muted text-xs block mb-0.5">Email</span>
                          <a
                            href={`mailto:${inquiry.email}`}
                            className="text-brand-warm underline hover:text-brand-bronze transition-colors"
                          >
                            {inquiry.email}
                          </a>
                        </div>
                        {inquiry.phone && (
                          <div>
                            <span className="text-brand-muted text-xs block mb-0.5">{t('admin.inquiries.phone') || 'Phone'}</span>
                            <a
                              href={`tel:${inquiry.phone.replace(/\s+/g, '')}`}
                              className="text-brand-warm underline hover:text-brand-bronze transition-colors"
                            >
                              {inquiry.phone}
                            </a>
                          </div>
                        )}
                        {inquiry.service && (
                          <div>
                            <span className="text-brand-muted text-xs block mb-0.5">{t('admin.inquiries.service') || 'Service'}</span>
                            <span className="text-brand-warm font-light">{inquiry.service}</span>
                          </div>
                        )}
                      </div>

                      {/* Message body */}
                      <div className="bg-brand-black/60 p-4 rounded border border-brand-charcoal mb-5">
                        <p className="text-brand-warm font-body text-sm whitespace-pre-wrap leading-relaxed">
                          {inquiry.message}
                        </p>
                      </div>

                      {/* Action buttons */}
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                        <div className="flex flex-wrap items-center gap-3">
                          <button
                            onClick={() => handleReplyInquiry(inquiry)}
                            className="px-4 py-2 bg-brand-bronze hover:bg-brand-bronze/90 text-brand-black font-semibold rounded text-sm transition-colors flex items-center space-x-1.5"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" />
                            </svg>
                            <span>{t('admin.inquiries.reply') || 'Reply via Email'}</span>
                          </button>

                          <button
                            onClick={() => handleToggleInquiryStatus(inquiry)}
                            disabled={updatingInquiryId === inquiry.id}
                            className="px-3 py-2 bg-brand-charcoal hover:bg-brand-charcoal/80 text-brand-warm rounded text-sm transition-colors flex items-center space-x-1.5 disabled:opacity-50"
                          >
                            {updatingInquiryId === inquiry.id && <LoadingSpinner size="xs" />}
                            <span>
                              {isNew
                                ? (t('admin.inquiries.markReplied') || 'Mark as Replied')
                                : (t('admin.inquiries.markNew') || 'Mark as New')}
                            </span>
                          </button>
                        </div>

                        <button
                          onClick={() => handleDeleteInquiry(inquiry.id)}
                          disabled={deletingInquiryId === inquiry.id}
                          className="px-3 py-2 bg-red-900/20 text-red-400 border border-red-500/40 rounded text-sm hover:bg-red-900/40 transition-colors flex items-center space-x-1.5 disabled:opacity-50"
                        >
                          {deletingInquiryId === inquiry.id && <LoadingSpinner size="xs" />}
                          <span>{t('admin.inquiries.delete') || 'Delete'}</span>
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'reviews' && (
          <div>
            <h2 className="font-display text-2xl text-brand-warm mb-6">
              {t('admin.reviews.title') || 'Review Management'}
            </h2>
            {reviewsLoading ? (
              <div className="text-brand-muted">Loading reviews...</div>
            ) : (
              <div className="space-y-4">
                {reviews.map((review) => (
                  <div key={review.id} className="bg-brand-dark p-6 rounded-lg">
                    <div className="flex justify-between items-start mb-4">
                      <div>
                        <h3 className="font-heading text-lg text-brand-warm mb-1">
                          {review.author}
                        </h3>
                        <p className="text-brand-muted text-sm">{review.event} • {review.date}</p>
                      </div>
                      <div className="flex space-x-2">
                        <button
                          onClick={() => handleToggleVisibility(review.id, review.isVisible !== false)}
                          disabled={togglingReviewId === review.id}
                          className={`px-3 py-1 rounded text-sm flex items-center space-x-1 disabled:opacity-50 disabled:cursor-not-allowed ${
                            review.isVisible !== false
                              ? 'bg-green-900/20 text-green-400 border border-green-500/50'
                              : 'bg-red-900/20 text-red-400 border border-red-500/50'
                          }`}
                        >
                          {togglingReviewId === review.id && <LoadingSpinner size="xs" />}
                          <span>{review.isVisible !== false ? (t('admin.reviews.visible') || 'Visible') : (t('admin.reviews.hidden') || 'Hidden')}</span>
                        </button>
                        <button
                          onClick={() => handleDeleteReview(review.id)}
                          disabled={deletingReviewId === review.id}
                          className="px-3 py-1 bg-red-900/20 text-red-400 border border-red-500/50 rounded text-sm hover:bg-red-900/40 disabled:opacity-50 disabled:cursor-not-allowed flex items-center space-x-1"
                        >
                          {deletingReviewId === review.id && <LoadingSpinner size="xs" />}
                          <span>{t('admin.reviews.delete') || 'Delete'}</span>
                        </button>
                      </div>
                    </div>
                    <blockquote className="text-brand-muted italic">
                      "{review.quote}"
                    </blockquote>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'galleries' && (
          <div>
            <div className="flex justify-between items-center mb-6">
              <h2 className="font-display text-2xl text-brand-warm">
                {t('admin.galleries.title') || 'Gallery Management'}
              </h2>
              <button
                onClick={() => setShowCreateGallery(!showCreateGallery)}
                className="btn-primary"
              >
                {showCreateGallery ? (t('admin.galleries.cancel') || 'Cancel') : (t('admin.galleries.createNew') || 'Create New Gallery')}
              </button>
            </div>

            {progress && <p className="text-sm text-brand-muted mb-4">
              {progress.total && t('admin.galleries.previewProgress', progress)}
              {progress.failed > 0 && t('admin.galleries.previewError')}
            </p>}
            {showCreateGallery && (
              <div className="bg-brand-dark p-6 rounded-lg mb-6">
                <h3 className="font-heading text-lg text-brand-warm mb-4">
                  {editingGallery 
                    ? (t('admin.galleries.editForm.title') || 'Edit Gallery')
                    : (t('admin.galleries.createForm.title') || 'Create New Gallery')
                  }
                </h3>
                <form onSubmit={editingGallery ? handleUpdateGallery : handleCreateGallery} className="space-y-4">
                  <div>
                    <label className="block text-brand-warm font-medium mb-2">
                      {t('admin.galleries.createForm.name') || 'Gallery Name'}
                    </label>
                    <input
                      type="text"
                      value={galleryForm.name}
                      onChange={(e) => setGalleryForm(prev => ({ ...prev, name: e.target.value }))}
                      required
                      className="w-full px-4 py-3 bg-brand-black border border-brand-charcoal rounded-md text-brand-warm placeholder-brand-muted focus:outline-none focus:border-brand-bronze"
                      placeholder={t('admin.galleries.createForm.namePlaceholder') || 'e.g., Barbi & Andor'}
                    />
                  </div>

                  <div>
                    <label className="block text-brand-warm font-medium mb-2">
                      {t('admin.galleries.createForm.slug') || 'URL Slug'}
                    </label>
                    <input
                      type="text"
                      value={galleryForm.slug}
                      readOnly
                      className="w-full px-4 py-3 bg-brand-charcoal border border-brand-charcoal rounded-md text-brand-muted cursor-not-allowed"
                      placeholder={t('admin.galleries.createForm.slugPlaceholder') || 'barbi-andor'}
                    />
                    <p className="text-brand-muted text-sm mt-1">
                      {t('admin.galleries.createForm.slugHelp') || 'Auto-generated from gallery name for clean URLs'}
                    </p>
                  </div>

                  <div>
                    <label className="block text-brand-warm font-medium mb-2">
                      {t('admin.galleries.createForm.type') || 'Gallery Type'}
                    </label>
                    <select
                      value={galleryForm.type}
                      onChange={(e) => setGalleryForm(prev => ({ ...prev, type: e.target.value }))}
                      className="w-full px-4 py-3 bg-brand-black border border-brand-charcoal rounded-md text-brand-warm focus:outline-none focus:border-brand-bronze"
                    >
                      {GALLERY_TYPES.map((type) => (
                        <option key={type} value={type}>
                          {type.charAt(0).toUpperCase() + type.slice(1)}
                        </option>
                      ))}
                    </select>
                    <p className="text-brand-muted text-sm mt-1">
                      {t('admin.galleries.createForm.typeHelp') || 'Wedding galleries appear on the Wedding Galleries page; all other types appear on the Portfolio page.'}
                    </p>
                  </div>

                  <div className="flex items-center space-x-3">
                    <input
                      type="checkbox"
                      id="galleryVisible"
                      checked={galleryForm.isVisible}
                      onChange={(e) => setGalleryForm(prev => ({ ...prev, isVisible: e.target.checked }))}
                      className="w-4 h-4 accent-brand-bronze"
                    />
                    <label htmlFor="galleryVisible" className="text-brand-warm font-medium">
                      {t('admin.galleries.createForm.visible') || 'Visible on public site'}
                    </label>
                  </div>

                  <div>
                    <label className="block text-brand-warm font-medium mb-2">
                      {t('admin.galleries.createForm.images') || 'Images'}
                    </label>
                    <input
                      key={fileInputKey}
                      type="file"
                      multiple
                      accept="image/*"
                      onChange={handleImageSelect}
                      className="w-full px-4 py-3 bg-brand-black border border-brand-charcoal rounded-md text-brand-warm file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-medium file:bg-brand-bronze file:text-brand-black hover:file:bg-brand-bronze/80"
                    />
                    <p className="text-brand-muted text-xs mt-1">
                      You can pick from multiple folders — each selection adds to the list below.
                    </p>
                    {galleryForm.images.length > 0 && (
                      <div className="mt-2">
                        <p className="text-brand-bronze text-sm mb-2">
                          {galleryForm.images.length} photo{galleryForm.images.length !== 1 ? 's' : ''} selected
                        </p>
                        <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
                          {galleryForm.images.map((image, index) => (
                            <div key={index} className="flex items-center bg-brand-charcoal px-3 py-1 rounded-md">
                              <span className="text-sm text-brand-warm mr-2 max-w-[160px] truncate">{image.name}</span>
                              <button
                                type="button"
                                onClick={() => removeImage(index)}
                                className="text-red-400 hover:text-red-300 flex-shrink-0"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {uploadProgress && (
                      <div className="mt-3">
                        <div className="flex justify-between text-xs text-brand-muted mb-1">
                          <span>Uploading photos...</span>
                          <span>{uploadProgress.done} / {uploadProgress.total}</span>
                        </div>
                        <div className="w-full bg-brand-charcoal rounded-full h-2">
                          <div
                            className="bg-brand-bronze h-2 rounded-full transition-all duration-300"
                            style={{ width: `${(uploadProgress.done / uploadProgress.total) * 100}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={galleryFormLoading}
                    className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-2"
                  >
                    {galleryFormLoading && <LoadingSpinner size="sm" />}
                    <span>
                      {galleryFormLoading 
                        ? (editingGallery ? (t('admin.galleries.updating') || 'Updating...') : (t('admin.galleries.creating') || 'Creating...'))
                        : (editingGallery ? (t('admin.galleries.update') || 'Update Gallery') : (t('admin.galleries.create') || 'Create Gallery'))
                      }
                    </span>
                  </button>

                  {editingGallery && (
                    <button
                      type="button"
                      onClick={cancelEditing}
                      className="w-full mt-2 px-4 py-2 bg-brand-charcoal hover:bg-brand-charcoal/80 text-brand-warm rounded-md transition-colors"
                    >
                      {t('admin.galleries.cancelEdit') || 'Cancel Edit'}
                    </button>
                  )}
                </form>
              </div>
            )}

            {galleriesLoading ? (
              <div className="flex items-center justify-center py-12">
                <LoadingSpinner size="md" className="mr-3" />
                <span className="text-brand-muted">{t('admin.galleries.loading') || 'Loading galleries...'}</span>
              </div>
            ) : (
              <div className="space-y-4">
                {galleries.map((gallery) => (
                  <div key={gallery.id} className="bg-brand-dark p-6 rounded-lg">
                    <div className="flex justify-between items-center">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <h3 className="font-heading text-lg text-brand-warm">
                            {gallery.name}
                          </h3>
                          <span className="px-2 py-0.5 bg-brand-charcoal text-brand-bronze text-xs uppercase tracking-wide rounded">
                            {gallery.type || 'portrait'}
                          </span>
                        </div>
                        <p className="text-brand-muted text-sm">
                          Created: {new Date(gallery.created).toLocaleDateString()}
                        </p>
                        <p className="text-brand-muted text-sm">
                          URL: /gallery/{gallery.id}
                        </p>
                      </div>
                      <div className="flex space-x-2">
                        <button
                          onClick={() => handleToggleGalleryVisibility(gallery.id, gallery.isVisible !== false)}
                          disabled={togglingGalleryId === gallery.id}
                          className={`px-3 py-1 rounded text-sm flex items-center space-x-1 disabled:opacity-50 disabled:cursor-not-allowed ${
                            gallery.isVisible !== false
                              ? 'bg-green-900/20 text-green-400 border border-green-500/50'
                              : 'bg-red-900/20 text-red-400 border border-red-500/50'
                          }`}
                        >
                          {togglingGalleryId === gallery.id && <LoadingSpinner size="xs" />}
                          <span>{gallery.isVisible !== false ? (t('admin.galleries.visible') || 'Visible') : (t('admin.galleries.hidden') || 'Hidden')}</span>
                        </button>
                        <button
                          onClick={() => toggleManagePictures(gallery.id)}
                          className="px-3 py-1 bg-brand-charcoal text-brand-warm rounded text-sm hover:bg-brand-charcoal/80"
                        >
                          {managingPicturesGalleryId === gallery.id
                            ? (t('admin.galleries.hidePhotos') || 'Hide Photos')
                            : (t('admin.galleries.managePhotos') || 'Manage Photos')}
                        </button>
                        <button
                          onClick={() => startEditingGallery(gallery)}
                          className="px-3 py-1 bg-brand-charcoal text-brand-warm rounded text-sm hover:bg-brand-charcoal/80"
                        >
                          {t('admin.galleries.edit') || 'Edit'}
                        </button>
                        <button
                          onClick={() => handleDeleteGallery(gallery.id, gallery.name)}
                          disabled={deletingGalleryId === gallery.id}
                          className="px-3 py-1 bg-red-900/20 text-red-400 border border-red-500/50 rounded text-sm hover:bg-red-900/40 disabled:opacity-50 disabled:cursor-not-allowed flex items-center space-x-1"
                        >
                          {deletingGalleryId === gallery.id && <LoadingSpinner size="xs" />}
                          <span>{t('admin.galleries.delete') || 'Delete'}</span>
                        </button>
                      </div>
                    </div>

                    <GalleryPasswordForm galleryId={gallery.id} />

                    {managingPicturesGalleryId === gallery.id && (
                      <div className="mt-4 pt-4 border-t border-brand-charcoal">
                        {fileTokenError ? (
                          <p role="alert" className="text-red-400 py-4">{t('admin.galleries.protectedImageError')}</p>
                        ) : picturesLoading || !fileToken ? (
                          <div className="flex items-center py-4">
                            <LoadingSpinner size="sm" className="mr-2" />
                            <span className="text-brand-muted text-sm">{t('admin.galleries.loadingPhotos') || 'Loading photos...'}</span>
                          </div>
                        ) : galleryPictures.length === 0 ? (
                          <p className="text-brand-muted text-sm py-2">{t('admin.galleries.noPhotos') || 'No photos in this gallery'}</p>
                        ) : (
                          <div>
                            <button type="button" disabled={!!currentJob || galleryFormLoading}
                              onClick={() => setPreviewQueue(jobs => [...jobs, galleryPictures])}
                              className="text-sm text-brand-bronze mb-3 disabled:opacity-50">
                              {t('admin.galleries.preparePreviews')}
                            </button>
                            {/* Helper row */}
                            <div className="flex items-center justify-between mb-3">
                              <p className="text-brand-muted text-xs">
                                {t('admin.galleries.photoSelectHint') || 'Click a photo to toggle its visibility. Changes are saved only when you click Commit.'}
                              </p>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const allVisible = {}
                                    galleryPictures.forEach(p => { allVisible[p.id] = true })
                                    setPendingVisibility(allVisible)
                                  }}
                                  className="px-2 py-1 text-xs bg-brand-charcoal text-brand-warm rounded hover:bg-brand-charcoal/70"
                                >
                                  {t('admin.galleries.selectAll') || 'All visible'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const allHidden = {}
                                    galleryPictures.forEach(p => { allHidden[p.id] = false })
                                    setPendingVisibility(allHidden)
                                  }}
                                  className="px-2 py-1 text-xs bg-brand-charcoal text-brand-warm rounded hover:bg-brand-charcoal/70"
                                >
                                  {t('admin.galleries.selectNone') || 'All hidden'}
                                </button>
                              </div>
                                                        {/* Photo grid */}
                            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-3">
                              {galleryPictures.map((picture, pIdx) => {
                                const savedVisible = picture.isVisible !== false
                                const pendingVisible = pendingVisibility[picture.id] ?? savedVisible
                                const isDirty = savedVisible !== pendingVisible

                                const activeCoverId = gallery.coverId || (typeof window !== 'undefined' ? sessionStorage.getItem(`gallery_cover_${gallery.id}`) : null) || galleryPictures[0]?.id
                                const isCover = picture.id === activeCoverId

                                return (
                                  <div
                                    key={picture.id}
                                    className="relative group select-none rounded overflow-hidden"
                                  >
                                    <img
                                      loading="lazy" decoding="async"
                                      src={pb.files.getURL(picture, picture.image, { thumb: '200x200', token: fileToken })}
                                      referrerPolicy="no-referrer"
                                      alt=""
                                      onClick={() => handleTogglePictureVisibility(picture.id)}
                                      className={`w-full aspect-square object-cover cursor-pointer transition-opacity ${
                                        pendingVisible ? 'opacity-100' : 'opacity-25'
                                      }`}
                                    />

                                    {/* Cover Badge or Set Cover Button */}
                                    {isCover ? (
                                      <div className="absolute top-1 left-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-brand-bronze text-brand-black shadow flex items-center gap-1 z-10 pointer-events-none">
                                        <span>★</span>
                                        <span>{t('admin.galleries.isCover') || 'Cover'}</span>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          handleSetCoverPhoto(gallery.id, picture.id)
                                        }}
                                        disabled={settingCoverId === picture.id}
                                        className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 bg-black/80 hover:bg-brand-bronze text-brand-warm hover:text-brand-black text-[10px] font-medium rounded z-10 flex items-center gap-1 border border-brand-charcoal"
                                        title={t('admin.galleries.setCover') || 'Set as Cover'}
                                      >
                                        {settingCoverId === picture.id ? <LoadingSpinner size="xs" /> : <span>★</span>}
                                        <span>{t('admin.galleries.setCover') || 'Set Cover'}</span>
                                      </button>
                                    )}

                                    {/* Dirty indicator ring */}
                                    {isDirty && (
                                      <div className="absolute inset-0 rounded ring-2 ring-brand-bronze pointer-events-none" />
                                    )}

                                    {/* Status badge */}
                                    <div
                                      onClick={() => handleTogglePictureVisibility(picture.id)}
                                      className={`absolute inset-x-1 bottom-1 px-1 py-0.5 rounded text-[10px] font-medium text-center cursor-pointer ${
                                        pendingVisible
                                          ? 'bg-green-900/80 text-green-300'
                                          : 'bg-red-900/80 text-red-300'
                                      }`}
                                    >
                                      {pendingVisible
                                        ? (t('admin.galleries.visible') || 'Visible')
                                        : (t('admin.galleries.hidden') || 'Hidden')
                                      }
                                    </div>
                                  </div>
                                )
                              })}
                            </div>     </div>

                            {/* Sticky commit bar — only shown when there are unsaved changes */}
                            {pendingChangeCount > 0 && (
                              <div className="sticky bottom-0 mt-4 flex items-center justify-between gap-3 bg-brand-dark border border-brand-bronze/50 rounded-lg px-4 py-3 shadow-lg">
                                <span className="text-brand-bronze text-sm font-medium">
                                  {pendingChangeCount === 1
                                    ? (t('admin.galleries.pendingChange') || '1 unsaved change')
                                    : (t('admin.galleries.pendingChanges') || '{{count}} unsaved changes').replace('{{count}}', pendingChangeCount)
                                  }
                                </span>
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    onClick={discardPictureChanges}
                                    disabled={committingPictures}
                                    className="px-3 py-1.5 text-sm bg-brand-charcoal text-brand-warm rounded hover:bg-brand-charcoal/70 disabled:opacity-50"
                                  >
                                    {t('admin.galleries.discardChanges') || 'Discard'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={commitPictureVisibility}
                                    disabled={committingPictures}
                                    className="px-4 py-1.5 text-sm bg-brand-bronze text-brand-black font-semibold rounded hover:bg-brand-bronze/80 disabled:opacity-50 flex items-center gap-2"
                                  >
                                    {committingPictures && <LoadingSpinner size="xs" />}
                                    {committingPictures
                                      ? (t('admin.galleries.committing') || 'Saving...')
                                      : (t('admin.galleries.commitChanges') || 'Commit Changes')
                                    }
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {galleries.length === 0 && !showCreateGallery && (
                  <div className="text-center py-12">
                    <p className="text-brand-muted mb-4">
                      {t('admin.galleries.noGalleries') || 'No galleries created yet'}
                    </p>
                    <button
                      onClick={() => setShowCreateGallery(true)}
                      className="btn-primary"
                    >
                      {t('admin.galleries.createFirst') || 'Create Your First Gallery'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default AdminDashboard
